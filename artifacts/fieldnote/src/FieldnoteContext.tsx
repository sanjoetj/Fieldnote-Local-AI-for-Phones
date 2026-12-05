import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import {
  getRouterStats,
  logRoute,
  readMemories,
  readMessages,
  readNotes,
  readReminders,
} from './database';
import { LOCAL_SYSTEM_PROMPT, mockLocalOutput, parseLocalOutput } from './agent';
import { runCloudTurn } from './cloudAgent';
import { hardRoute, mockRouterJson, parseRouteDecision } from './router';
import { downloadModelAssets, modelFilesExist, pauseModelDownload, type DownloadProgress } from './modelDownload';
import { executeLocalTool, TOOL_SCHEMA } from './tools';
import { createId, DEFAULT_SETTINGS, estimateTokens } from './types';
import { buildWorkflowDraftPrompt, parseWorkflowDraft } from './workflowAI';
import { normalizeWorkflowReferenceImage } from './workflowImageCodec';
import { runWorkflowAgent } from './workflowRunner';
import type {
  AgentMessage,
  AppSettings,
  MemoryFact,
  ModelDownloadState,
  Note,
  Reminder,
  RouteName,
  RouteDecision,
  ToolPermissions,
} from './types';
import type {
  LocalWorkflowGenerator,
  WorkflowDraft,
  WorkflowDraftRequest,
  WorkflowImageForModel,
  WorkflowRunMode,
  WorkflowRecord,
  WorkflowRunCallbacks,
  WorkflowVaultAccount,
} from './workflowTypes';
import { getNativeGenerator } from './nativeModelRegistry';
import {
  registerWorkflowVisionGenerator,
  waitForWorkflowVisionGenerator,
} from './nativeWorkflowVisionRegistry';

type WorkflowVisionStatus = 'idle' | 'loading' | 'ready' | 'error';

interface RouterStats {
  local: number;
  cloud: number;
  sandbox: number;
  totalTokens: number;
}

interface FieldnoteContextValue {
  settings: AppSettings;
  settingsLoaded: boolean;
  messages: AgentMessage[];
  memories: MemoryFact[];
  notes: Note[];
  reminders: Reminder[];
  stats: RouterStats;
  busy: boolean;
  hasCloudKey: boolean;
  cloudKeySaved: boolean;
  hasSandboxKey: boolean;
  modelDownload: ModelDownloadState;
  runtimeStatus: 'mock' | 'loading' | 'ready' | 'error';
  runtimeError: string | null;
  workflowVisionStatus: WorkflowVisionStatus;
  workflowVisionProgress: number;
  workflowVisionError: string | null;
  setWorkflowVisionActive: (active: boolean) => void;
  setWorkflowVisionState: (
    status: Exclude<WorkflowVisionStatus, 'idle'>,
    progress?: number,
    error?: string | null,
  ) => void;
  updateSettings: (
    patch: Omit<Partial<AppSettings>, 'tools'> & { tools?: Partial<ToolPermissions> },
  ) => Promise<void>;
  setCloudApiKey: (key: string) => Promise<void>;
  setSandboxApiKey: (key: string) => Promise<void>;
  finishOnboarding: () => Promise<void>;
  sendMessage: (message: string, useComputer?: boolean) => Promise<void>;
  draftWorkflow: (request: WorkflowDraftRequest) => Promise<WorkflowDraft>;
  runWorkflow: (
    workflow: WorkflowRecord,
    images: WorkflowImageForModel[],
    vaultAccount: WorkflowVaultAccount | null,
    callbacks: WorkflowRunCallbacks,
    mode: WorkflowRunMode,
  ) => Promise<string>;
  addMemory: (fact: string) => Promise<void>;
  editMemory: (id: string, fact: string) => Promise<void>;
  deleteMemory: (id: string) => Promise<void>;
  createNote: (title: string, body: string) => Promise<void>;
  deleteNote: (id: string) => Promise<void>;
  completeReminder: (id: string) => Promise<void>;
  deleteReminder: (id: string) => Promise<void>;
  refresh: () => Promise<void>;
  startModelDownload: () => Promise<void>;
  pauseDownload: () => Promise<void>;
  setRuntimeState: (status: 'loading' | 'ready' | 'error', error?: string | null) => void;
}

const Context = createContext<FieldnoteContextValue | null>(null);
const SETTINGS_KEY = 'fieldnote-settings-v1';
const CLOUD_KEY = 'fieldnote-cloud-key-v1';
const SANDBOX_KEY = 'fieldnote-e2b-key-v1';
const MODEL_SOURCE_INVALIDATED_KEY = 'fieldnote-model-source-invalidated-v1';
const ROUTER_PROMPT = `You are a routing classifier. Decide whether a request should run on the phone or use the configured cloud endpoint.
Return only JSON: {"route":"local"|"cloud","reason":"short explanation","confidence":0.0}.
Choose local for rewrites, short summaries, translation, private memory, and enabled local tools.
Choose cloud for web or live information, explicit cloud requests, codebase work, complex tasks, or more than three steps.
When uncertain, choose cloud with confidence below 0.6.`;

async function loadCloudKey(): Promise<string> {
  try {
    return Platform.OS === 'web' ? '' : (await SecureStore.getItemAsync(CLOUD_KEY)) ?? '';
  } catch {
    return '';
  }
}

async function storeCloudKey(value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (value) throw new Error('Cloud keys are saved only in the native app, where SecureStore is available.');
    return;
  }
  if (value) await SecureStore.setItemAsync(CLOUD_KEY, value);
  else await SecureStore.deleteItemAsync(CLOUD_KEY);
}

async function loadSandboxKey(): Promise<string> {
  try {
    return Platform.OS === 'web' ? '' : (await SecureStore.getItemAsync(SANDBOX_KEY)) ?? '';
  } catch {
    return '';
  }
}

async function storeSandboxKey(value: string): Promise<void> {
  if (Platform.OS === 'web') {
    if (value) throw new Error('E2B keys are saved only in the native app, where SecureStore is available.');
    return;
  }
  if (value) await SecureStore.setItemAsync(SANDBOX_KEY, value);
  else await SecureStore.deleteItemAsync(SANDBOX_KEY);
}

export function FieldnoteProvider({ children }: { children: React.ReactNode }) {
  const db = useSQLiteContext();
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [messages, setMessages] = useState<AgentMessage[]>([]);
  const [memories, setMemories] = useState<MemoryFact[]>([]);
  const [notes, setNotes] = useState<Note[]>([]);
  const [reminders, setReminders] = useState<Reminder[]>([]);
  const [stats, setStats] = useState<RouterStats>({
    local: 0,
    cloud: 0,
    sandbox: 0,
    totalTokens: 0,
  });
  const [busy, setBusy] = useState(false);
  const [hasCloudKey, setHasCloudKey] = useState(false);
  const [cloudKeySaved, setCloudKeySaved] = useState(false);
  const [hasSandboxKey, setHasSandboxKey] = useState(false);
  const [modelDownload, setModelDownload] = useState<ModelDownloadState>({
    status: 'not-installed',
    progress: 0,
    fileSizeBytes: null,
    error: null,
  });
  const [runtimeStatus, setRuntimeStatus] = useState<'mock' | 'loading' | 'ready' | 'error'>(
    'mock',
  );
  const [runtimeError, setRuntimeError] = useState<string | null>(null);
  const [NativeModelBridge, setNativeModelBridge] =
    useState<React.ComponentType | null>(null);
  const [workflowVisionActive, setWorkflowVisionActive] = useState(false);
  const [workflowVisionStatus, setWorkflowVisionStatus] =
    useState<WorkflowVisionStatus>('idle');
  const [workflowVisionProgress, setWorkflowVisionProgress] = useState(0);
  const [workflowVisionError, setWorkflowVisionError] = useState<string | null>(null);
  const [NativeWorkflowVisionBridge, setNativeWorkflowVisionBridge] =
    useState<React.ComponentType | null>(null);

  const setWorkflowVisionState = useCallback((
    status: Exclude<WorkflowVisionStatus, 'idle'>,
    progress = 0,
    error: string | null = null,
  ) => {
    setWorkflowVisionStatus(status);
    setWorkflowVisionProgress(progress);
    setWorkflowVisionError(error);
  }, []);

  const refresh = useCallback(async () => {
    const [nextMessages, nextMemories, nextNotes, nextReminders, nextStats] =
      await Promise.all([
        readMessages(db),
        readMemories(db),
        readNotes(db),
        readReminders(db),
        getRouterStats(db),
      ]);
    setMessages(nextMessages);
    setMemories(nextMemories);
    setNotes(nextNotes);
    setReminders(nextReminders);
    setStats(nextStats);
  }, [db]);

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const [storedSettings, storedKey, storedSandboxKey, sourceInvalidated, filesExist] = await Promise.all([
          AsyncStorage.getItem(SETTINGS_KEY),
          loadCloudKey(),
          loadSandboxKey(),
          AsyncStorage.getItem(MODEL_SOURCE_INVALIDATED_KEY),
          modelFilesExist().catch(() => false),
        ]);
        if (!alive) return;
        if (storedSettings) {
          const parsed = JSON.parse(storedSettings) as Partial<AppSettings>;
          setSettings({
            ...DEFAULT_SETTINGS,
            ...parsed,
            tools: { ...DEFAULT_SETTINGS.tools, ...parsed.tools },
          });
        }
        setHasCloudKey(Boolean(storedKey));
        setCloudKeySaved(Boolean(storedKey));
        setHasSandboxKey(Boolean(storedSandboxKey));
        if (filesExist && sourceInvalidated !== 'true') {
          setModelDownload({
            status: 'ready',
            progress: 100,
            fileSizeBytes: null,
            error: null,
          });
          setRuntimeStatus('loading');
        } else {
          setModelDownload({
            status: 'not-installed',
            progress: 0,
            fileSizeBytes: null,
            error: null,
          });
        }
        await refresh();
      } catch (error) {
        if (alive) {
          setModelDownload((state) => ({
            ...state,
            error: error instanceof Error ? error.message : 'Could not open Fieldnote storage.',
          }));
        }
      } finally {
        if (alive) setSettingsLoaded(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, [refresh]);

  const updateSettings = useCallback(
    async (
      patch: Omit<Partial<AppSettings>, 'tools'> & { tools?: Partial<ToolPermissions> },
    ) => {
    const next: AppSettings = {
      ...settings,
      ...patch,
      tools: patch.tools ? { ...settings.tools, ...patch.tools } : settings.tools,
    };
    const modelSourceChanged =
      (patch.modelUrl !== undefined && patch.modelUrl !== settings.modelUrl) ||
      (patch.modelSha256 !== undefined && patch.modelSha256 !== settings.modelSha256);
    if (modelSourceChanged) {
      await AsyncStorage.setItem(MODEL_SOURCE_INVALIDATED_KEY, 'true');
    }
    setSettings(next);
    await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
    if (modelSourceChanged) {
      setModelDownload({
        status: 'not-installed',
        progress: 0,
        fileSizeBytes: null,
        error: null,
      });
      setRuntimeStatus('mock');
      setRuntimeError(null);
    }
    },
    [settings],
  );

  const setCloudApiKey = useCallback(async (key: string) => {
    await storeCloudKey(key.trim());
    setHasCloudKey(Boolean(key.trim()));
    setCloudKeySaved(Boolean(key.trim()));
  }, []);

  const setSandboxApiKey = useCallback(async (key: string) => {
    await storeSandboxKey(key.trim());
    setHasSandboxKey(Boolean(key.trim()));
  }, []);

  const finishOnboarding = useCallback(async () => {
    await updateSettings({ hasOnboarded: true });
  }, [updateSettings]);

  const addMemory = useCallback(
    async (fact: string) => {
      const clean = fact.trim();
      if (!clean) return;
      await db.runAsync(
        'INSERT OR IGNORE INTO memories (id, fact, created_at) VALUES (?, ?, ?)',
        createId(),
        clean,
        new Date().toISOString(),
      );
      await refresh();
    },
    [db, refresh],
  );

  const editMemory = useCallback(
    async (id: string, fact: string) => {
      const clean = fact.trim();
      if (!clean) return;
      await db.runAsync('UPDATE memories SET fact = ? WHERE id = ?', clean, id);
      await refresh();
    },
    [db, refresh],
  );

  const deleteMemory = useCallback(
    async (id: string) => {
      await db.runAsync('DELETE FROM memories WHERE id = ?', id);
      await refresh();
    },
    [db, refresh],
  );

  const createNote = useCallback(
    async (title: string, body: string) => {
      const cleanTitle = title.trim();
      const cleanBody = body.trim();
      if (!cleanTitle || !cleanBody) throw new Error('Add a title and note text.');
      await db.runAsync(
        'INSERT INTO notes (id, title, body, created_at) VALUES (?, ?, ?, ?)',
        createId(),
        cleanTitle,
        cleanBody,
        new Date().toISOString(),
      );
      await refresh();
    },
    [db, refresh],
  );

  const deleteNote = useCallback(
    async (id: string) => {
      await db.runAsync('DELETE FROM notes WHERE id = ?', id);
      await refresh();
    },
    [db, refresh],
  );

  const completeReminder = useCallback(
    async (id: string) => {
      await db.runAsync('UPDATE reminders SET done = 1 WHERE id = ?', id);
      await refresh();
    },
    [db, refresh],
  );

  const deleteReminder = useCallback(
    async (id: string) => {
      const row = await db.getFirstAsync<{ notification_id: string | null }>(
        'SELECT notification_id FROM reminders WHERE id = ?',
        id,
      );
      if (row?.notification_id) {
        try {
          const Notifications = await import('expo-notifications');
          await Notifications.cancelScheduledNotificationAsync(row.notification_id);
        } catch {
          // A removed OS notification does not prevent deleting the local reminder.
        }
      }
      await db.runAsync('DELETE FROM reminders WHERE id = ?', id);
      await refresh();
    },
    [db, refresh],
  );

  const setRuntimeState = useCallback(
    (status: 'loading' | 'ready' | 'error', error?: string | null) => {
      setRuntimeStatus(status);
      setRuntimeError(error ?? null);
    },
    [],
  );

  const startModelDownload = useCallback(async () => {
    setModelDownload({
      status: 'downloading',
      progress: 0,
      fileSizeBytes: null,
      error: null,
    });
    try {
      const paths = await downloadModelAssets(
        settings.modelUrl,
        settings.modelSha256,
        (progress: DownloadProgress) => {
          setModelDownload((current) => ({
            ...current,
            status: 'downloading',
            progress: progress.progress,
            fileSizeBytes: progress.totalBytes || current.fileSizeBytes,
            error: null,
          }));
        },
      );
      await AsyncStorage.removeItem(MODEL_SOURCE_INVALIDATED_KEY);
      setModelDownload({
        status: 'ready',
        progress: 100,
        fileSizeBytes: null,
        error: null,
      });
      setRuntimeStatus('loading');
      setRuntimeError(null);
      // Mounting the native bridge below consumes these local files.
      void paths;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'The download failed.';
      const paused = message === 'Download paused.';
      setModelDownload((current) => ({
        ...current,
        status: paused ? 'paused' : 'error',
        error: paused ? null : message,
      }));
      if (!paused) {
        setRuntimeStatus('mock');
        setRuntimeError(null);
      }
    }
  }, [settings.modelSha256, settings.modelUrl]);

  const pauseDownload = useCallback(async () => {
    await pauseModelDownload();
    setModelDownload((current) => ({ ...current, status: 'paused', error: null }));
  }, []);

  useEffect(() => {
    if (modelDownload.status !== 'ready') {
      setNativeModelBridge(null);
      return;
    }
    let active = true;
    setRuntimeStatus('loading');
    void import('../components/NativeModelBridge')
      .then((module) => {
        if (active) setNativeModelBridge(() => module.default);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message =
          error instanceof Error
            ? error.message
            : 'This preview does not include the native inference module.';
        setRuntimeStatus('error');
        setRuntimeError(message);
      });
    return () => {
      active = false;
    };
  }, [modelDownload.status]);

  useEffect(() => {
    if (!workflowVisionActive) {
      setNativeWorkflowVisionBridge(null);
      registerWorkflowVisionGenerator(null);
      setWorkflowVisionStatus('idle');
      setWorkflowVisionProgress(0);
      setWorkflowVisionError(null);
      return;
    }
    let active = true;
    setWorkflowVisionState('loading');
    void import('../components/NativeWorkflowVisionBridge')
      .then((module) => {
        if (active) setNativeWorkflowVisionBridge(() => module.default);
      })
      .catch((error: unknown) => {
        if (!active) return;
        const message = error instanceof Error
          ? error.message
          : 'This build does not include the on-device vision runtime.';
        registerWorkflowVisionGenerator(null, message);
        setWorkflowVisionState('error', 0, message);
      });
    return () => {
      active = false;
    };
  }, [workflowVisionActive, setWorkflowVisionState]);

  const addAssistantMessage = useCallback(
    async (content: string, route: RouteName, reason: string, createdAt: string) => {
      const assistant: AgentMessage = {
        id: createId(),
        role: 'assistant',
        content,
        createdAt,
        route,
        reason,
      };
      await db.runAsync(
        'INSERT INTO messages (id, role, content, route, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        assistant.id,
        assistant.role,
        assistant.content,
        assistant.route ?? null,
        assistant.reason ?? null,
        assistant.createdAt,
      );
      setMessages((current) => [...current, assistant]);
    },
    [db],
  );

  const sendMessage = useCallback(
    async (rawMessage: string, useComputer = false) => {
      const text = rawMessage.trim();
      if (!text || busy) return;
      setBusy(true);
      const createdAt = new Date().toISOString();
      const userMessage: AgentMessage = {
        id: createId(),
        role: 'user',
        content: text,
        createdAt,
      };
      setMessages((current) => [...current, userMessage]);
      try {
        await db.runAsync(
          'INSERT INTO messages (id, role, content, created_at) VALUES (?, ?, ?, ?)',
          userMessage.id,
          userMessage.role,
          userMessage.content,
          userMessage.createdAt,
        );
      } catch {
        setMessages((current) => [
          ...current.filter((message) => message.id !== userMessage.id),
          {
            id: createId(),
            role: 'assistant',
            content: 'I could not save this message locally, so it was not sent anywhere.',
            createdAt: new Date().toISOString(),
            route: 'local',
            reason: 'Local storage failed; the request was not sent',
          },
        ]);
        setBusy(false);
        return;
      }
      const startedAt = Date.now();
      const recentHistory = messages
        .slice(-12)
        .map((message) => ({ role: message.role, content: message.content }));
      const memorySummary = memories
        .slice(0, 40)
        .map((memory) => `- ${memory.fact}`)
        .join('\n')
        .slice(0, 3000);
      let decision: RouteDecision = useComputer
        ? {
            route: 'cloud',
            reason: 'Computer mode selected for this message',
            confidence: 1,
          }
        : hardRoute(text, settings.forceLocal) ??
          parseRouteDecision(mockRouterJson(text));
      const nativeGenerator = getNativeGenerator();
      if (!useComputer && !hardRoute(text, settings.forceLocal) && nativeGenerator) {
        try {
          decision = parseRouteDecision(
            await nativeGenerator(`${ROUTER_PROMPT}\n\nRequest:\n${text}`),
          );
        } catch {
          decision = {
            route: 'cloud',
            reason: 'The on-device router could not make a reliable decision',
            confidence: 0.2,
          };
        }
      }
      let answer = '';
      try {
        if (useComputer) {
          if (settings.forceLocal) {
            decision = {
              route: 'local',
              reason: 'Force local is on; Computer mode was blocked',
              confidence: 1,
            };
            answer = 'Force local is on, so this request was not sent to the cloud or sandbox.';
          } else if (!settings.tools.sandbox) {
            decision = {
              route: 'local',
              reason: 'Remote computer tool is off',
              confidence: 1,
            };
            answer = 'Turn on Remote computer in Tools before using Computer mode.';
          } else {
            const sandboxApiKey = await loadSandboxKey();
            if (!sandboxApiKey) {
              decision = {
                route: 'local',
                reason: 'No E2B key is saved on this phone',
                confidence: 1,
              };
              answer = 'Save your E2B API key in Settings before using Computer mode.';
            } else if (!settings.cloudEndpoint.trim()) {
              decision = {
                route: 'local',
                reason: 'No cloud model endpoint is configured',
                confidence: 1,
              };
              answer = 'Add a cloud endpoint in Settings before using Computer mode.';
            } else {
              const cloudTurn = await runCloudTurn({
                endpoint: settings.cloudEndpoint,
                apiKey: await loadCloudKey(),
                model: settings.cloudModel,
                userMessage: text,
                history: [],
                memorySummary: '',
                settings,
                db,
                sandboxApiKey,
              });
              answer = cloudTurn.text;
              if (cloudTurn.sandboxUsed) {
                decision = {
                  route: 'sandbox',
                  reason: 'Ran in a temporary E2B sandbox with internet disabled',
                  confidence: 1,
                };
              } else {
                decision = {
                  route: 'cloud',
                  reason: 'Only this message was sent; the sandbox was not needed',
                  confidence: 1,
                };
              }
            }
          }
        } else if (decision.route === 'cloud') {
          answer = (await runCloudTurn({
            endpoint: settings.cloudEndpoint,
            apiKey: await loadCloudKey(),
            model: settings.cloudModel,
            userMessage: text,
            history: fitHistory(recentHistory, text, memorySummary),
            memorySummary,
            settings,
            db,
          })).text;
        } else {
          const prompt = makeLocalPrompt(text, recentHistory, memorySummary);
          const toolResults: string[] = [];
          let toolRounds = 0;
          let malformedRetries = 0;
          let escalated = false;
          for (let attempt = 0; attempt < 3; attempt += 1) {
            const activeGenerator = getNativeGenerator();
            const rawOutput = activeGenerator
              ? await activeGenerator(
                  `${prompt}\n\n${toolResults.length ? `Last local tool result: ${toolResults.at(-1)}\n` : ''}Now respond to the latest user request. If a tool is needed, return one JSON object with tool_call.name and tool_call.arguments. If you cannot complete it locally, return {"escalate":true,"reason":"..."}.`,
                )
              : mockLocalOutput(text, toolResults.at(-1));
            let output;
            try {
              output = parseLocalOutput(rawOutput);
            } catch (error) {
              malformedRetries += 1;
              if (malformedRetries < 2 && attempt < 2) continue;
              decision = {
                route: 'cloud',
                reason: 'The local model returned an invalid tool response',
                confidence: 0.2,
              };
              escalated = true;
              break;
            }
            if (output.kind === 'escalate') {
              decision = {
                route: 'cloud',
                reason: output.reason || 'The local model requested cloud help',
                confidence: 0.2,
              };
              escalated = true;
              break;
            }
            if (output.kind === 'tool') {
              toolRounds += 1;
              if (toolRounds > 3) {
                decision = {
                  route: 'cloud',
                  reason: 'The local tool limit was reached',
                  confidence: 0.2,
                };
                escalated = true;
                break;
              }
              try {
                const result = await executeLocalTool(db, settings, output.call.name, output.call.arguments);
                toolResults.push(result.message);
                await refresh();
                continue;
              } catch (error) {
                const message =
                  error instanceof Error ? error.message : 'The local tool could not complete.';
                // A deliberate opt-out is not escalated; the user controls each tool.
                if (/is off|permission was not granted/i.test(message)) {
                  answer = message;
                  break;
                }
                decision = {
                  route: 'cloud',
                  reason: `Local tool failed: ${message}`,
                  confidence: 0.2,
                };
                escalated = true;
                break;
              }
            }
            answer = output.text;
            break;
          }
          if (!answer && toolRounds === 3 && !escalated) {
            decision = {
              route: 'cloud',
              reason: 'The local tool loop reached its three-call limit',
              confidence: 0.2,
            };
            escalated = true;
          }
          if (escalated) {
            if (settings.forceLocal) {
              answer =
                'I could not complete this locally. Force local is on, so nothing was sent to the cloud.';
              decision = { route: 'local', reason: 'Force local is on; cloud escalation blocked', confidence: 1 };
            } else {
              answer = (await runCloudTurn({
                endpoint: settings.cloudEndpoint,
                apiKey: await loadCloudKey(),
                model: settings.cloudModel,
                userMessage: text,
                history: fitHistory(recentHistory, text, memorySummary),
                memorySummary,
                settings,
                db,
              })).text;
            }
          }
          if (!answer) answer = 'I could not complete that turn. Please try again.';
        }
      } catch (error) {
        answer = error instanceof Error ? error.message : 'The request could not be completed.';
      }
      const latency = Date.now() - startedAt;
      try {
        await addAssistantMessage(answer, decision.route, decision.reason, new Date().toISOString());
        await logRoute(db, decision.route, decision.reason, latency, estimateTokens(text + answer));
        await refresh();
      } catch (error) {
        setMessages((current) => [
          ...current,
          {
            id: createId(),
            role: 'assistant',
            content: `I finished the turn, but could not save it to local history: ${
              error instanceof Error ? error.message : 'storage error'
            }`,
            createdAt: new Date().toISOString(),
            route: decision.route,
            reason: decision.reason,
          },
        ]);
      } finally {
        setBusy(false);
      }
    },
    [
      addAssistantMessage,
      busy,
      db,
      memories,
      messages,
      refresh,
      settings,
    ],
  );

  const draftWorkflow = useCallback(
    async (request: WorkflowDraftRequest) => {
      const prompt = buildWorkflowDraftPrompt(request);
      if (request.images.length) {
        const images = request.images.slice(0, 3).map((image, index) => ({
          label: `Reference image ${index + 1}`,
          frame: normalizeWorkflowReferenceImage(image),
        }));
        setWorkflowVisionActive(true);
        try {
          const generator = await waitForWorkflowVisionGenerator();
          const raw = await generator({ prompt, images, maxNewTokens: 1_024 });
          return parseWorkflowDraft(raw);
        } finally {
          setWorkflowVisionActive(false);
        }
      }
      const generator = getNativeGenerator();
      if (!generator) {
        const detail = runtimeStatus === 'error' && runtimeError
          ? ` ${runtimeError}`
          : ' Download or finish loading Gemma from the AI tab, then try again.';
        throw new Error(`The on-device text model is not ready.${detail}`);
      }
      const raw = await generator(prompt, { maxNewTokens: 1_024, temperature: 0.2 });
      return parseWorkflowDraft(raw);
    },
    [runtimeError, runtimeStatus, setWorkflowVisionActive],
  );

  const runWorkflow = useCallback(
    async (
      workflow: WorkflowRecord,
      images: WorkflowImageForModel[],
      vaultAccount: WorkflowVaultAccount | null,
      callbacks: WorkflowRunCallbacks,
      requestedMode: WorkflowRunMode,
    ) => {
      if (!settings.tools.sandbox) {
        throw new Error('Enable Remote computer in Tools before running a workflow.');
      }
      if (requestedMode === 'cloud' && settings.forceLocal) {
        throw new Error('Force local is on, so this workflow cannot use a cloud model.');
      }
      const e2bApiKey = await loadSandboxKey();
      if (!e2bApiKey) throw new Error('Save an E2B API key in Settings before running a workflow.');
      let mode = requestedMode;
      let localGenerator: LocalWorkflowGenerator | undefined;
      try {
        if (mode === 'local') {
          setWorkflowVisionActive(true);
          try {
            localGenerator = await waitForWorkflowVisionGenerator(callbacks.signal);
          } catch (error) {
            if (callbacks.signal?.aborted) throw new Error('Workflow run stopped.');
            const reason = error instanceof Error ? error.message : 'The on-device vision model could not be loaded.';
            if (
              settings.forceLocal ||
              !settings.cloudEndpoint.trim() ||
              !(await callbacks.confirmCloudFallback?.(reason))
            ) {
              throw new Error(`On-device vision is unavailable: ${reason}`);
            }
            mode = 'cloud';
            setWorkflowVisionActive(false);
          }
        }
        if (mode === 'cloud' && !settings.cloudEndpoint.trim()) {
          throw new Error('Add a cloud endpoint in Settings before running a cloud workflow.');
        }
        return await runWorkflowAgent({
          endpoint: settings.cloudEndpoint,
          apiKey: mode === 'cloud' || (!settings.forceLocal && settings.cloudEndpoint.trim())
            ? await loadCloudKey()
            : '',
          e2bApiKey,
          model: settings.cloudModel,
          mode,
          forceLocal: settings.forceLocal,
          localGenerator,
          workflow,
          images,
          vaultAccount,
          callbacks: {
            ...callbacks,
            onCloudFallback: () => setWorkflowVisionActive(false),
          },
        });
      } finally {
        setWorkflowVisionActive(false);
      }
    },
    [settings],
  );

  const value = useMemo<FieldnoteContextValue>(
    () => ({
      settings,
      settingsLoaded,
      messages,
      memories,
      notes,
      reminders,
      stats,
      busy,
      hasCloudKey,
      cloudKeySaved,
      hasSandboxKey,
      modelDownload,
      runtimeStatus,
      runtimeError,
      workflowVisionStatus,
      workflowVisionProgress,
      workflowVisionError,
      setWorkflowVisionActive,
      setWorkflowVisionState,
      updateSettings,
      setCloudApiKey,
      setSandboxApiKey,
      finishOnboarding,
      sendMessage,
      draftWorkflow,
      runWorkflow,
      addMemory,
      editMemory,
      deleteMemory,
      createNote,
      deleteNote,
      completeReminder,
      deleteReminder,
      refresh,
      startModelDownload,
      pauseDownload,
      setRuntimeState,
    }),
    [
      addMemory,
      busy,
      cloudKeySaved,
      hasSandboxKey,
      completeReminder,
      createNote,
      deleteMemory,
      deleteNote,
      deleteReminder,
      draftWorkflow,
      editMemory,
      finishOnboarding,
      hasCloudKey,
      messages,
      memories,
      modelDownload,
      notes,
      pauseDownload,
      refresh,
      reminders,
      runtimeError,
      runtimeStatus,
      workflowVisionError,
      workflowVisionProgress,
      workflowVisionStatus,
      runWorkflow,
      sendMessage,
      setWorkflowVisionActive,
      setWorkflowVisionState,
      setCloudApiKey,
      setSandboxApiKey,
      setRuntimeState,
      settings,
      settingsLoaded,
      startModelDownload,
      stats,
      updateSettings,
    ],
  );

  return (
    <Context.Provider value={value}>
      {children}
      {!workflowVisionActive && NativeModelBridge ? <NativeModelBridge /> : null}
      {workflowVisionActive && NativeWorkflowVisionBridge ? <NativeWorkflowVisionBridge /> : null}
    </Context.Provider>
  );
}

export function useFieldnote(): FieldnoteContextValue {
  const value = useContext(Context);
  if (!value) throw new Error('useFieldnote must be used inside FieldnoteProvider.');
  return value;
}

function makeLocalPrompt(
  latest: string,
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  memorySummary: string,
): string {
  const localTools = TOOL_SCHEMA.map(
    ({ function: definition }) =>
      `${definition.name}: ${definition.description ?? ''} ${JSON.stringify(definition.parameters ?? {})}`,
  ).join('\n');
  const header = `${LOCAL_SYSTEM_PROMPT}\n\nAvailable local tools:\n${localTools}\nUse a tool by returning only {"tool_call":{"name":"...","arguments":{...}}}.\n\nSaved memory summary:\n${memorySummary || 'No saved facts.'}\n\n`;
  const tail = history.slice(-12);
  const lines: string[] = [];
  let room = 4096 * 4 - header.length - latest.length - 120;
  for (const message of [...tail].reverse()) {
    const line = `${message.role}: ${message.content}\n`;
    if (room <= 0) break;
    lines.unshift(line.slice(-room));
    room -= line.length;
  }
  return `${header}${lines.join('')}user: ${latest}`;
}

function fitHistory(
  history: Array<{ role: 'user' | 'assistant'; content: string }>,
  latest: string,
  memory: string,
): Array<{ role: 'user' | 'assistant'; content: string }> {
  let remaining = 4096 * 4 - latest.length - memory.length - 1500;
  const result: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  for (const message of [...history.slice(-11)].reverse()) {
    if (remaining <= 0) break;
    const content = message.content.slice(-remaining);
    result.unshift({ ...message, content });
    remaining -= content.length;
  }
  return result;
}