import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import * as FileSystem from 'expo-file-system/legacy';
import * as ImagePicker from 'expo-image-picker';
import * as Notifications from 'expo-notifications';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import { ActionButton, BodyText, Card, FieldInput, Screen, SectionTitle, SmallLabel } from '@/components/FieldnoteUi';
import { useColors } from '@/hooks/useColors';
import { useFieldnote } from '@/src/FieldnoteContext';
import { createId } from '@/src/types';
import { deleteVaultAccount, readVaultAccounts, readVaultCredentials } from '@/src/vaultStore';
import { readWorkflows, recordWorkflowRun, removeWorkflow, saveWorkflow } from '@/src/workflowStore';
import type {
  WorkflowImageForModel,
  WorkflowImageReference,
  WorkflowMessage,
  WorkflowPlatform,
  WorkflowRunMode,
  WorkflowRecord,
  WorkflowRepeat,
  WorkflowStep,
  WorkflowVaultAccount,
} from '@/src/workflowTypes';
import { WORKFLOW_TEMPLATES } from '@/src/workflowTemplates';

const MAX_REFERENCE_IMAGES = 3;
const MAX_REFERENCE_BYTES = 1_200_000;
const WEEKDAYS = [
  { label: 'Sun', value: 1 },
  { label: 'Mon', value: 2 },
  { label: 'Tue', value: 3 },
  { label: 'Wed', value: 4 },
  { label: 'Thu', value: 5 },
  { label: 'Fri', value: 6 },
  { label: 'Sat', value: 7 },
];

export default function WorkflowStudioScreen() {
  const colors = useColors();
  const db = useSQLiteContext();
  const router = useRouter();
  const params = useLocalSearchParams<{ workflowId?: string | string[] }>();
  const {
    settings,
    hasSandboxKey,
    draftWorkflow,
    runWorkflow,
    workflowVisionStatus,
    workflowVisionProgress,
  } = useFieldnote();
  const [records, setRecords] = useState<WorkflowRecord[]>([]);
  const [accounts, setAccounts] = useState<WorkflowVaultAccount[]>([]);
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [goal, setGoal] = useState('');
  const [platform, setPlatform] = useState<WorkflowPlatform>('browser');
  const [successCriteria, setSuccessCriteria] = useState('');
  const [steps, setSteps] = useState<WorkflowStep[]>([]);
  const [images, setImages] = useState<WorkflowImageReference[]>([]);
  const [pendingImageDeletes, setPendingImageDeletes] = useState<string[]>([]);
  const [conversation, setConversation] = useState<WorkflowMessage[]>([]);
  const [composer, setComposer] = useState('');
  const [repeat, setRepeat] = useState<WorkflowRepeat>('manual');
  const [reminderHour, setReminderHour] = useState('9');
  const [reminderWeekday, setReminderWeekday] = useState(2);
  const [vaultAccountId, setVaultAccountId] = useState<string | null>(null);
  const [notificationId, setNotificationId] = useState<string | null>(null);
  const [lastRunAt, setLastRunAt] = useState<string | null>(null);
  const [lastRunSummary, setLastRunSummary] = useState<string | null>(null);
  const [drafting, setDrafting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState('');
  const [progress, setProgress] = useState('');
  const [runScreenshot, setRunScreenshot] = useState<string | null>(null);
  const [previewVisible, setPreviewVisible] = useState(false);
  const [previewStep, setPreviewStep] = useState(0);
  const [accountPickerVisible, setAccountPickerVisible] = useState(false);
  const [templatesExpanded, setTemplatesExpanded] = useState(true);
  const abortController = useRef<AbortController | null>(null);

  const selectedAccount = useMemo(
    () => accounts.find((account) => account.id === vaultAccountId) ?? null,
    [accounts, vaultAccountId],
  );
  const activeRecord = useMemo(
    () => records.find((record) => record.id === workflowId) ?? null,
    [records, workflowId],
  );
  const runUnavailableReason = Platform.OS === 'web'
    ? 'Run workflows in the native app so the E2B key and app vault stay in device secure storage.'
    : !settings.tools.sandbox
      ? 'Enable Remote computer in Tools before running workflows.'
      : !hasSandboxKey
        ? 'Add an E2B API key in Settings.'
        : '';
  const workflowVisionPercent = workflowVisionProgress > 0
    ? Math.round(Math.min(100, workflowVisionProgress <= 1 ? workflowVisionProgress * 100 : workflowVisionProgress))
    : null;

  const reload = useCallback(async () => {
    const [nextRecords, nextAccounts] = await Promise.all([
      readWorkflows(db),
      readVaultAccounts(db),
    ]);
    setRecords(nextRecords);
    setAccounts(nextAccounts);
  }, [db]);

  const loadRecord = useCallback((record: WorkflowRecord) => {
    setWorkflowId(record.id);
    setTitle(record.title);
    setGoal(record.goal);
    setPlatform(record.platform);
    setSuccessCriteria(record.successCriteria);
    setSteps(record.steps);
    setImages(record.images);
    setPendingImageDeletes([]);
    setConversation(record.conversation);
    setRepeat(record.repeat);
    setReminderHour(String(record.reminderHour));
    setReminderWeekday(record.reminderWeekday);
    setVaultAccountId(record.vaultAccountId);
    setNotificationId(record.notificationId);
    setLastRunAt(record.lastRunAt);
    setLastRunSummary(record.lastRunSummary);
    setComposer('');
    setNotice('');
  }, []);

  useFocusEffect(useCallback(() => {
    let alive = true;
    void (async () => {
      setLoading(true);
      try {
        const [nextRecords, nextAccounts] = await Promise.all([
          readWorkflows(db),
          readVaultAccounts(db),
        ]);
        if (!alive) return;
        setRecords(nextRecords);
        setAccounts(nextAccounts);
        const requestedId = Array.isArray(params.workflowId) ? params.workflowId[0] : params.workflowId;
        const requested = requestedId ? nextRecords.find((record) => record.id === requestedId) : null;
        const shouldLoadRequested = requested && requested.id !== workflowId;
        if (shouldLoadRequested) {
          loadRecord(requested);
          router.setParams({ workflowId: undefined });
        }
        const checkedAccountId = shouldLoadRequested ? requested.vaultAccountId : vaultAccountId;
        if (checkedAccountId && !nextAccounts.some((account) => account.id === checkedAccountId)) {
          setVaultAccountId(null);
        }
      } catch (error) {
        if (alive) setNotice(error instanceof Error ? error.message : 'Could not load saved workflows.');
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [db, params.workflowId, workflowId, vaultAccountId, loadRecord, router]));

  function startNewWorkflow() {
    const persistedUris = new Set(activeRecord?.images.map((image) => image.uri) ?? []);
    for (const image of images) {
      if (!persistedUris.has(image.uri)) {
        void FileSystem.deleteAsync(image.uri, { idempotent: true }).catch(() => undefined);
      }
    }
    setWorkflowId(null);
    setTitle('');
    setGoal('');
    setPlatform('browser');
    setSuccessCriteria('');
    setSteps([]);
    setImages([]);
    setPendingImageDeletes([]);
    setConversation([]);
    setComposer('');
    setRepeat('manual');
    setReminderHour('9');
    setReminderWeekday(2);
    setVaultAccountId(null);
    setNotificationId(null);
    setLastRunAt(null);
    setLastRunSummary(null);
    setNotice('');
    setProgress('');
    setRunScreenshot(null);
  }

  const addReferenceImages = async () => {
    if (images.length >= MAX_REFERENCE_IMAGES) {
      setNotice(`A workflow can have up to ${MAX_REFERENCE_IMAGES} image references.`);
      return;
    }
    try {
      const result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsMultipleSelection: true,
        selectionLimit: MAX_REFERENCE_IMAGES - images.length,
        quality: 0.65,
      });
      if (result.canceled) return;
      const directory = FileSystem.documentDirectory
        ? `${FileSystem.documentDirectory}fieldnote-workflow-references/`
        : null;
      if (!directory) throw new Error('Device document storage is unavailable.');
      await FileSystem.makeDirectoryAsync(directory, { intermediates: true });

      const additions: WorkflowImageReference[] = [];
      for (const asset of result.assets.slice(0, MAX_REFERENCE_IMAGES - images.length)) {
        const mimeType = normalizeImageMimeType(asset.mimeType, asset.uri);
        if (!mimeType) {
          setNotice('Choose a PNG, JPEG, or WebP reference image.');
          continue;
        }
        const info = await FileSystem.getInfoAsync(asset.uri);
        if (info.exists && info.size && info.size > MAX_REFERENCE_BYTES) {
          setNotice('Each reference image must be smaller than 1.2 MB. Choose a smaller image.');
          continue;
        }
        const id = createId();
        const extension = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
        const uri = `${directory}${id}.${extension}`;
        await FileSystem.copyAsync({ from: asset.uri, to: uri });
        additions.push({ id, uri, mimeType });
      }
      if (additions.length) {
        setImages((current) => [...current, ...additions].slice(0, MAX_REFERENCE_IMAGES));
        setNotice(`${additions.length} image reference${additions.length === 1 ? '' : 's'} added. They remain on this device until removed.`);
      }
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Could not add image references.');
    }
  };

  const removeImage = async (image: WorkflowImageReference) => {
    setImages((current) => current.filter((item) => item.id !== image.id));
    const persisted = records
      .find((record) => record.id === workflowId)
      ?.images.some((item) => item.uri === image.uri);
    if (persisted) {
      setPendingImageDeletes((current) => [...current, image.uri]);
    } else {
      await FileSystem.deleteAsync(image.uri, { idempotent: true }).catch(() => undefined);
    }
  };

  const readImagesForModel = async (references: WorkflowImageReference[]): Promise<WorkflowImageForModel[]> => {
    const output: WorkflowImageForModel[] = [];
    for (const image of references.slice(0, MAX_REFERENCE_IMAGES)) {
      const info = await FileSystem.getInfoAsync(image.uri);
      if (!info.exists) throw new Error('An image reference is missing from device storage. Remove it or add it again.');
      if (info.size && info.size > MAX_REFERENCE_BYTES) {
        throw new Error('An image reference is over 1.2 MB. Remove it and choose a smaller image.');
      }
      const base64 = await FileSystem.readAsStringAsync(image.uri, {
        encoding: FileSystem.EncodingType.Base64,
      });
      if (base64.length > 1_600_000) throw new Error('An image reference is too large for on-device model processing.');
      output.push({ mimeType: image.mimeType, base64 });
    }
    return output;
  };

  const submitDraft = async () => {
    const prompt = composer.trim();
    if (!prompt || drafting) return;
    const userMessage: WorkflowMessage = { role: 'user', content: prompt };
    const previousMessages: WorkflowMessage[] = steps.length
      ? [
          ...conversation,
          {
            role: 'assistant',
            content: `Current editable workflow draft:\n${JSON.stringify({
              title,
              goal,
              platform,
              successCriteria,
              steps: steps.map(({ title: stepTitle, instruction, expectedResult }) => ({
                title: stepTitle,
                instruction,
                expectedResult,
              })),
            })}`,
          },
        ]
      : conversation;
    setConversation((current) => [...current, userMessage]);
    setComposer('');
    setDrafting(true);
    setNotice('');
    try {
      const modelImages = await readImagesForModel(images);
      const draft = await draftWorkflow({
        prompt,
        conversation: previousMessages,
        images: modelImages,
      });
      applyDraft(draft);
      setConversation((current) => [
        ...current,
        { role: 'assistant', content: `Drafted ${draft.steps.length} editable steps. Review the sequence and expected results below.` },
      ]);
      setNotice('Draft updated. Edit any step, then preview or save it.');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Could not draft the workflow.';
      setNotice(message);
      setConversation((current) => [...current, { role: 'assistant', content: `Draft failed: ${message}` }]);
    } finally {
      setDrafting(false);
    }
  };

  const applyDraft = (draft: {
    title: string;
    goal: string;
    platform: WorkflowPlatform;
    successCriteria: string;
    steps: WorkflowStep[];
  }) => {
    setTitle(draft.title);
    setGoal(draft.goal);
    setPlatform(draft.platform);
    setSuccessCriteria(draft.successCriteria);
    setSteps(draft.steps);
  };

  const startFromTemplate = (template: (typeof WORKFLOW_TEMPLATES)[number]) => {
    startNewWorkflow();
    setTitle(template.title);
    setGoal(template.goal);
    setPlatform(template.platform);
    setSuccessCriteria(template.successCriteria);
    setSteps(template.steps.map((step) => ({ ...step, id: createId() })));
    setNotice('Template loaded as a new workflow. Review and edit every step before saving or running it.');
    setTemplatesExpanded(false);
  };

  const scheduleWorkflowReminder = async (
    id: string,
    repeatMode: WorkflowRepeat,
    hour: number,
    weekday: number,
    workflowTitle: string,
  ): Promise<{ notificationId: string | null; message: string }> => {
    if (repeatMode === 'manual') return { notificationId: null, message: '' };
    if (Platform.OS === 'web') {
      return { notificationId: null, message: 'Schedule saved; reminder notifications are available in the native app.' };
    }
    try {
      const current = await Notifications.getPermissionsAsync();
      const permission = current.granted ? current : await Notifications.requestPermissionsAsync();
      if (!permission.granted) {
        return { notificationId: null, message: 'Schedule saved, but notifications are off. Enable them to receive reminders.' };
      }
      if (Platform.OS === 'android') {
        await Notifications.setNotificationChannelAsync('workflow-reminders', {
          name: 'Workflow reminders',
          importance: Notifications.AndroidImportance.DEFAULT,
        });
      }
      const trigger = repeatMode === 'daily'
        ? { type: Notifications.SchedulableTriggerInputTypes.DAILY, hour, minute: 0 } as const
        : {
            type: Notifications.SchedulableTriggerInputTypes.WEEKLY,
            weekday,
            hour,
            minute: 0,
          } as const;
      const notificationId = await Notifications.scheduleNotificationAsync({
        content: {
          title: `Workflow reminder: ${workflowTitle}`,
          body: 'Tap to review and run this workflow. It will not run automatically.',
          data: { workflowId: id },
        },
        trigger,
      });
      return { notificationId, message: `A ${repeatMode} reminder is set for ${formatHour(hour)}.` };
    } catch {
      return { notificationId: null, message: 'Schedule saved. Reminder notifications are not available on this device.' };
    }
  };

  const saveCurrent = async (): Promise<WorkflowRecord | null> => {
    if (saving) return null;
    if (!title.trim() || !goal.trim() || steps.length < 1) {
      setNotice('Add a workflow name, a goal, and at least one step before saving.');
      return null;
    }
    const hour = Number(reminderHour);
    if (repeat !== 'manual' && (!Number.isInteger(hour) || hour < 0 || hour > 23)) {
      setNotice('Choose a reminder hour between 0 and 23 (for example, 9 for 9 AM).');
      return null;
    }
    setSaving(true);
    const id = workflowId ?? createId();
    const previousNotificationId = notificationId;
    let newlyScheduledId: string | null = null;
    try {
      const scheduled = await scheduleWorkflowReminder(
        id,
        repeat,
        hour,
        reminderWeekday,
        title.trim(),
      );
      newlyScheduledId = scheduled.notificationId;
      const record: WorkflowRecord = {
        id,
        title: title.trim(),
        goal: goal.trim(),
        platform,
        successCriteria: successCriteria.trim() || 'Confirm the expected result is visible.',
        steps,
        images,
        conversation,
        repeat,
        reminderHour: Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 9,
        reminderWeekday,
        vaultAccountId,
        notificationId: scheduled.notificationId,
        lastRunAt,
        lastRunSummary,
        updatedAt: new Date().toISOString(),
      };
      await saveWorkflow(db, record);
      for (const uri of pendingImageDeletes) {
        await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
      }
      setPendingImageDeletes([]);
      if (previousNotificationId && previousNotificationId !== newlyScheduledId) {
        await Notifications.cancelScheduledNotificationAsync(previousNotificationId).catch(() => undefined);
      }
      await reload();
      loadRecord(record);
      setNotice(scheduled.message || 'Workflow saved on this device.');
      return record;
    } catch (error) {
      if (newlyScheduledId) await Notifications.cancelScheduledNotificationAsync(newlyScheduledId).catch(() => undefined);
      setNotice(error instanceof Error ? error.message : 'The workflow could not be saved.');
      return null;
    } finally {
      setSaving(false);
    }
  };

  const confirmRun = async () => {
    const record = await saveCurrent();
    if (!record) return;
    const choices: Array<{ text: string; style?: 'cancel'; onPress?: () => void }> = [
      { text: 'Cancel', style: 'cancel' as const },
      { text: 'On-device (recommended)', onPress: () => approveRun(record, 'local') },
    ];
    if (!settings.forceLocal && settings.cloudEndpoint.trim()) {
      choices.push({
        text: 'Use cloud model',
        onPress: () => approveRun(record, 'cloud'),
      });
    }
    Alert.alert(
      'Choose a model for this run',
      'On-device vision is the default. You can choose your configured cloud model for this run, or approve a cloud handoff later if the local model cannot continue.',
      choices,
      { cancelable: false },
    );
  };

  const approveRun = (record: WorkflowRecord, mode: WorkflowRunMode) => {
    const modelPrivacy = mode === 'local'
      ? 'Workflow steps and screenshots are analyzed by on-device vision. Reference images pass through Fieldnote’s API service for image conversion, then are analyzed on this phone. Nothing is sent to the configured cloud model unless you approve a handoff.'
      : 'The workflow, selected reference images, and screenshots are sent to your configured cloud model until a vault value is entered.';
    Alert.alert(
      'Approve this workflow run?',
      `A temporary E2B desktop will have public internet access for up to five minutes. ${modelPrivacy} After the first vault field is filled, no further screenshots are sent to any model. Account values stay out of the model conversation and are typed directly into the desktop. No main-chat history or saved memories are included. The run will not proceed with external changes such as sending, posting, buying, or deleting unless you approve them separately.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Start approved run', onPress: () => void executeRun(record, mode) },
      ],
      { cancelable: false },
    );
  };

  const executeRun = async (record: WorkflowRecord, mode: WorkflowRunMode) => {
    if (running) return;
    const controller = new AbortController();
    abortController.current = controller;
    setRunning(true);
    setNotice('');
    setProgress(mode === 'local' ? 'Preparing on-device vision…' : 'Starting a temporary desktop…');
    setRunScreenshot(null);
    let summary = 'Run stopped.';
    let credentialCache: { username: string; password: string } | null = null;
    try {
      const modelImages = await readImagesForModel(record.images);
      const account = accounts.find((item) => item.id === record.vaultAccountId) ?? null;
      summary = await runWorkflow(record, modelImages, account, {
        getSecret: async (field) => {
          if (!account) throw new Error('Link an app account in the vault first.');
          if (!credentialCache) credentialCache = await readVaultCredentials(db, account.id);
          return credentialCache[field];
        },
        onProgress: (message, screenshot) => {
          setProgress(message);
          if (screenshot) setRunScreenshot(screenshot);
        },
        confirmVaultFill: (field, selectedAccount) => new Promise<boolean>((resolve) => {
          Alert.alert(
            'Confirm app-account entry',
            `Fieldnote is ready to fill the ${field} for ${selectedAccount.label}. Check that the screenshot shows ${selectedAccount.domain} and the correct field is focused. The value will go only to the desktop, not the model. Continue?`,
            [
              { text: 'Stop run', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Fill field', onPress: () => resolve(true) },
            ],
            { cancelable: false },
          );
        }),
        confirmExternalChange: (reason) => new Promise<boolean>((resolve) => {
          Alert.alert(
            'Confirm external change',
            reason,
            [
              { text: 'Stop here', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Allow this action', onPress: () => resolve(true) },
            ],
            { cancelable: false },
          );
        }),
        confirmCloudFallback: (reason) => new Promise<boolean>((resolve) => {
          Alert.alert(
            'Send this run to the cloud model?',
            `The on-device model cannot continue: ${reason}\n\nIf you approve, the saved workflow, selected reference images, and current desktop screenshot will be sent to your configured cloud endpoint. Vault values will remain withheld, and screenshots stay withheld after the first vault field.`,
            [
              { text: 'Stop run', style: 'cancel', onPress: () => resolve(false) },
              { text: 'Send to cloud', onPress: () => resolve(true) },
            ],
            { cancelable: false },
          );
        }),
        signal: controller.signal,
      }, mode);
      setNotice(`Workflow completed: ${summary}`);
    } catch (error) {
      summary = error instanceof Error ? error.message : 'The workflow could not be completed.';
      setNotice(summary);
    } finally {
      credentialCache = null;
      abortController.current = null;
      setRunning(false);
      setProgress('');
      setRunScreenshot(null);
      try {
        await recordWorkflowRun(db, record.id, summary);
        await reload();
        const refreshed = (await readWorkflows(db)).find((item) => item.id === record.id);
        if (refreshed) loadRecord(refreshed);
      } catch {
        setNotice((current) => `${current} The run result could not be saved locally.`);
      }
    }
  };

  const stopRun = () => {
    abortController.current?.abort();
    setProgress('Stopping the run and closing the temporary desktop…');
  };

  const showPreview = () => {
    if (!steps.length) {
      setNotice('Draft or add steps before previewing the sequence.');
      return;
    }
    setPreviewStep(0);
    setPreviewVisible(true);
  };

  const deleteCurrent = () => {
    const record = activeRecord;
    if (!record) return;
    Alert.alert(
      'Delete this workflow?',
      'The saved steps, schedule, and local image references will be removed. A linked vault account will remain in the vault.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete workflow',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              try {
                if (record.notificationId) {
                  await Notifications.cancelScheduledNotificationAsync(record.notificationId).catch(() => undefined);
                }
                await removeWorkflow(db, record.id);
                const imageUris = new Set([...record.images, ...images].map((image) => image.uri));
                for (const uri of imageUris) {
                  await FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => undefined);
                }
                await reload();
                startNewWorkflow();
                setNotice('Workflow deleted.');
              } catch (error) {
                setNotice(error instanceof Error ? error.message : 'The workflow could not be deleted.');
              }
            })();
          },
        },
      ],
    );
  };

  const updateStep = (id: string, patch: Partial<WorkflowStep>) => {
    setSteps((current) => current.map((step) => step.id === id ? { ...step, ...patch } : step));
  };
  const moveStep = (index: number, offset: -1 | 1) => {
    const nextIndex = index + offset;
    if (nextIndex < 0 || nextIndex >= steps.length) return;
    setSteps((current) => {
      const copy = [...current];
      [copy[index], copy[nextIndex]] = [copy[nextIndex], copy[index]];
      return copy;
    });
  };

  return (
    <>
      <Screen
        title="Automate"
        subtitle="Use computer control with most apps you can access in a browser or desktop—without building a separate integration for each app."
      >
        <Card>
          <BodyText>
            Automation uses on-device vision by default and a temporary remote desktop with public internet access. You can choose the configured cloud model for a run, or approve a cloud handoff if local vision cannot continue. Some mobile-only or automation-blocked apps may not work.
          </BodyText>
        </Card>
        <Card>
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ expanded: templatesExpanded }}
            onPress={() => setTemplatesExpanded((current) => !current)}
            style={styles.listHeader}
          >
            <SectionTitle>Workflow templates</SectionTitle>
            <Feather
              name={templatesExpanded ? 'chevron-up' : 'chevron-down'}
              size={18}
              color={colors.mutedForeground}
            />
          </Pressable>
          {templatesExpanded ? (
            <>
              <BodyText>Editable starting points with built-in steps and success checks. Review them for your app before the first run.</BodyText>
              {WORKFLOW_TEMPLATES.map((template) => (
                <Pressable
                  key={template.id}
                  accessibilityRole="button"
                  accessibilityLabel={`Use ${template.title} template`}
                  onPress={() => startFromTemplate(template)}
                  style={({ pressed }) => [
                    styles.templateRow,
                    {
                      backgroundColor: colors.background,
                      borderColor: colors.border,
                      opacity: pressed ? 0.76 : 1,
                    },
                  ]}
                >
                  <View style={styles.templateCopy}>
                    <Text style={[styles.templateTitle, { color: colors.foreground }]}>{template.title}</Text>
                    <Text style={[styles.templateSummary, { color: colors.mutedForeground }]}>{template.summary}</Text>
                  </View>
                  <Feather name="arrow-up-right" size={17} color={colors.primary} />
                </Pressable>
              ))}
            </>
          ) : null}
        </Card>
        <Card>
          <View style={styles.listHeader}>
            <SectionTitle>Saved workflows</SectionTitle>
            <Pressable
              accessibilityRole="button"
              onPress={startNewWorkflow}
              style={[styles.newButton, { backgroundColor: colors.secondary }]}
            >
              <Feather name="plus" size={14} color={colors.primary} />
              <Text style={[styles.newButtonText, { color: colors.secondaryForeground }]}>New</Text>
            </Pressable>
          </View>
          {loading ? (
            <BodyText>Loading workflows…</BodyText>
          ) : records.length ? (
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.workflowList}>
              {records.map((record) => (
                <Pressable
                  accessibilityRole="button"
                  key={record.id}
                  onPress={() => loadRecord(record)}
                  style={[
                    styles.workflowChip,
                    {
                      backgroundColor: record.id === workflowId ? colors.primary : colors.secondary,
                      borderColor: record.id === workflowId ? colors.primary : colors.border,
                    },
                  ]}
                >
                  <Text
                    numberOfLines={1}
                    style={[
                      styles.workflowChipText,
                      { color: record.id === workflowId ? colors.primaryForeground : colors.secondaryForeground },
                    ]}
                  >
                    {record.title}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          ) : (
            <BodyText>Your saved workflows stay on this device. Start with a template above or create one from scratch.</BodyText>
          )}
        </Card>

        <Card>
          <SectionTitle>{workflowId ? 'Edit workflow' : 'Describe the task'}</SectionTitle>
          <BodyText>
            Studio uses only this workflow’s conversation and selected images. It does not use your main chat, memories, notes, or phone data.
          </BodyText>
          {conversation.length ? (
            <View style={styles.conversation}>
              {conversation.slice(-8).map((message, index) => (
                <View
                  key={`${message.role}-${index}`}
                  style={[
                    styles.message,
                    {
                      alignSelf: message.role === 'user' ? 'flex-end' : 'flex-start',
                      backgroundColor: message.role === 'user' ? colors.secondary : colors.background,
                      borderColor: colors.border,
                    },
                  ]}
                >
                  <Text style={[styles.messageRole, { color: colors.primary }]}>
                    {message.role === 'user' ? 'YOU' : 'STUDIO'}
                  </Text>
                  <Text selectable style={[styles.messageText, { color: colors.foreground }]}>
                    {message.content}
                  </Text>
                </View>
              ))}
            </View>
          ) : null}
          <FieldInput
            accessibilityLabel="Workflow task or refinement message"
            value={composer}
            onChangeText={setComposer}
            placeholder={conversation.length
              ? 'Add a detail or ask Studio to refine the steps…'
              : 'Describe what should happen, where it happens, and what success looks like…'}
            multiline
            maxLength={4_000}
          />
          <View style={styles.inlineButtons}>
            <ActionButton
              label={drafting ? 'Drafting on device…' : conversation.length ? 'Refine on device' : 'Draft on device'}
              onPress={() => void submitDraft()}
              loading={drafting}
              disabled={!composer.trim()}
              style={styles.flexButton}
            />
            <ActionButton
              label="Add images"
              secondary
              onPress={() => void addReferenceImages()}
              disabled={images.length >= MAX_REFERENCE_IMAGES || drafting}
              style={styles.flexButton}
            />
          </View>
          <Text style={[styles.helper, { color: colors.mutedForeground }]}>
            Drafts stay on this device. Text uses Gemma; JPEG or PNG references use on-device vision. Convert WebP references to JPEG or PNG first.
          </Text>
          {images.length ? (
            <View style={styles.imageList}>
              {images.map((image) => (
                <View key={image.id} style={[styles.imageReference, { borderColor: colors.border }]}>
                  <Image source={{ uri: image.uri }} style={styles.referenceThumb} />
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Remove image reference"
                    onPress={() => void removeImage(image)}
                    style={[styles.removeImage, { backgroundColor: colors.card }]}
                  >
                    <Feather name="x" size={13} color={colors.foreground} />
                  </Pressable>
                </View>
              ))}
              <Text style={[styles.helper, { color: colors.mutedForeground }]}>
                Reference images stay on this device while drafting. Cloud settings affect workflow runs only.
              </Text>
            </View>
          ) : null}
        </Card>

        {(title || goal || steps.length) ? (
          <>
            <Card>
              <SectionTitle>Workflow details</SectionTitle>
              <SmallLabel>NAME</SmallLabel>
              <FieldInput value={title} onChangeText={setTitle} placeholder="Weekly expense review" maxLength={100} />
              <SmallLabel>GOAL</SmallLabel>
              <FieldInput
                value={goal}
                onChangeText={setGoal}
                placeholder="What should this sequence accomplish?"
                multiline
                maxLength={500}
              />
              <SmallLabel>WORKS IN</SmallLabel>
              <View style={styles.inlineButtons}>
                <OptionPill label="Browser" selected={platform === 'browser'} onPress={() => setPlatform('browser')} />
                <OptionPill label="Desktop app" selected={platform === 'desktop'} onPress={() => setPlatform('desktop')} />
              </View>
              <SmallLabel>SUCCESS CHECK</SmallLabel>
              <FieldInput
                value={successCriteria}
                onChangeText={setSuccessCriteria}
                placeholder="What should be visible when it is done?"
                multiline
                maxLength={500}
              />
            </Card>

            <Card>
              <View style={styles.listHeader}>
                <SectionTitle>Editable steps</SectionTitle>
                <Text style={[styles.count, { color: colors.mutedForeground }]}>{steps.length}</Text>
              </View>
              {steps.map((step, index) => (
                <View key={step.id} style={[styles.stepEditor, { borderColor: colors.border }]}>
                  <View style={styles.stepHeader}>
                    <View style={[styles.stepNumber, { backgroundColor: colors.secondary }]}>
                      <Text style={[styles.stepNumberText, { color: colors.primary }]}>{index + 1}</Text>
                    </View>
                    <FieldInput
                      accessibilityLabel={`Step ${index + 1} title`}
                      value={step.title}
                      onChangeText={(value) => updateStep(step.id, { title: value })}
                      placeholder="Step name"
                      maxLength={100}
                      style={styles.stepTitleInput}
                    />
                    <Pressable accessibilityRole="button" accessibilityLabel="Move step up" onPress={() => moveStep(index, -1)} style={styles.iconButton}>
                      <Feather name="arrow-up" size={16} color={colors.mutedForeground} />
                    </Pressable>
                    <Pressable accessibilityRole="button" accessibilityLabel="Move step down" onPress={() => moveStep(index, 1)} style={styles.iconButton}>
                      <Feather name="arrow-down" size={16} color={colors.mutedForeground} />
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Remove step ${index + 1}`}
                      onPress={() => setSteps((current) => current.filter((item) => item.id !== step.id))}
                      style={styles.iconButton}
                    >
                      <Feather name="trash-2" size={15} color={colors.mutedForeground} />
                    </Pressable>
                  </View>
                  <SmallLabel>INSTRUCTION</SmallLabel>
                  <FieldInput
                    accessibilityLabel={`Step ${index + 1} instruction`}
                    value={step.instruction}
                    onChangeText={(value) => updateStep(step.id, { instruction: value })}
                    placeholder="What should the agent do?"
                    multiline
                    maxLength={500}
                  />
                  <SmallLabel>EXPECTED RESULT</SmallLabel>
                  <FieldInput
                    accessibilityLabel={`Step ${index + 1} expected result`}
                    value={step.expectedResult}
                    onChangeText={(value) => updateStep(step.id, { expectedResult: value })}
                    placeholder="What should appear afterward?"
                    multiline
                    maxLength={300}
                  />
                </View>
              ))}
              <ActionButton
                label="Add a step"
                secondary
                onPress={() => setSteps((current) => [
                  ...current,
                  { id: createId(), title: `Step ${current.length + 1}`, instruction: '', expectedResult: '' },
                ])}
              />
            </Card>

            <Card>
              <SectionTitle>Repeat schedule</SectionTitle>
              <BodyText>Schedules send a reminder to review and run the workflow. They never start a run automatically.</BodyText>
              <View style={styles.inlineButtons}>
                <OptionPill label="Manual" selected={repeat === 'manual'} onPress={() => setRepeat('manual')} />
                <OptionPill label="Daily" selected={repeat === 'daily'} onPress={() => setRepeat('daily')} />
                <OptionPill label="Weekly" selected={repeat === 'weekly'} onPress={() => setRepeat('weekly')} />
              </View>
              {repeat !== 'manual' ? (
                <>
                  <View style={styles.scheduleRow}>
                    <Text style={[styles.scheduleLabel, { color: colors.foreground }]}>Reminder hour (24-hour clock)</Text>
                    <FieldInput
                      accessibilityLabel="Reminder hour"
                      value={reminderHour}
                      onChangeText={(value) => setReminderHour(value.replace(/\D/g, '').slice(0, 2))}
                      keyboardType="number-pad"
                      maxLength={2}
                      style={styles.hourInput}
                    />
                  </View>
                  {repeat === 'weekly' ? (
                    <View style={styles.weekdays}>
                      {WEEKDAYS.map((day) => (
                        <OptionPill
                          key={day.value}
                          label={day.label}
                          selected={reminderWeekday === day.value}
                          onPress={() => setReminderWeekday(day.value)}
                          compact
                        />
                      ))}
                    </View>
                  ) : null}
                  <Text style={[styles.helper, { color: colors.mutedForeground }]}>
                    {repeat === 'daily'
                      ? `A reminder is planned for ${formatHour(Number(reminderHour) || 0)} each day.`
                      : `A reminder is planned for ${WEEKDAYS.find((day) => day.value === reminderWeekday)?.label} at ${formatHour(Number(reminderHour) || 0)}.`}
                  </Text>
                </>
              ) : null}
            </Card>

            <Card>
              <View style={styles.listHeader}>
                <SectionTitle>Linked app account</SectionTitle>
                <Pressable accessibilityRole="button" onPress={() => router.push('/vault')}>
                  <Text style={[styles.linkText, { color: colors.primary }]}>Manage vault</Text>
                </Pressable>
              </View>
              <BodyText>
                Only the selected login can be used in a run. Its secret stays out of the model prompt and is typed directly into the focused remote field.
              </BodyText>
              <Pressable
                accessibilityRole="button"
                onPress={() => setAccountPickerVisible(true)}
                style={[styles.accountPicker, { borderColor: colors.border, backgroundColor: colors.background }]}
              >
                <Feather name="lock" size={16} color={colors.primary} />
                <Text style={[styles.accountPickerText, { color: colors.foreground }]}>
                  {selectedAccount ? `${selectedAccount.label} · ${selectedAccount.domain}` : 'No account linked'}
                </Text>
                <Feather name="chevron-down" size={16} color={colors.mutedForeground} />
              </Pressable>
            </Card>

            {activeRecord?.lastRunAt ? (
              <Card>
                <SectionTitle>Most recent run</SectionTitle>
                <BodyText>{new Date(activeRecord.lastRunAt).toLocaleString()}</BodyText>
                <BodyText>{activeRecord.lastRunSummary || 'No run summary saved.'}</BodyText>
              </Card>
            ) : null}

            {notice ? (
              <Text accessibilityLiveRegion="polite" style={[styles.notice, { color: colors.mutedForeground }]}>
                {notice}
              </Text>
            ) : null}
            {runUnavailableReason ? (
              <Text style={[styles.helper, { color: colors.mutedForeground }]}>{runUnavailableReason}</Text>
            ) : null}
            <View style={styles.actionStack}>
              <ActionButton
                label="Preview sequence locally"
                secondary
                onPress={showPreview}
                disabled={running}
              />
              <ActionButton
                label="Save workflow"
                onPress={() => void saveCurrent()}
                loading={saving}
              />
              {running ? (
                <ActionButton label="Stop run" secondary onPress={stopRun} />
              ) : (
                <ActionButton
                  label="Approve and run with agent"
                  onPress={() => void confirmRun()}
                  disabled={Boolean(runUnavailableReason) || steps.length === 0}
                />
              )}
              {workflowId ? (
                <ActionButton label="Delete workflow" secondary onPress={deleteCurrent} />
              ) : null}
            </View>
          </>
        ) : null}
      </Screen>

      <Modal visible={previewVisible} animationType="slide" onRequestClose={() => setPreviewVisible(false)}>
        <View style={[styles.modalScreen, { backgroundColor: colors.background }]}>
          <View style={styles.modalHeader}>
            <View style={styles.modalHeading}>
              <Text style={[styles.modalEyebrow, { color: colors.primary }]}>LOCAL PREVIEW</Text>
              <Text style={[styles.modalTitle, { color: colors.foreground }]}>{title || 'Workflow preview'}</Text>
            </View>
            <Pressable accessibilityRole="button" accessibilityLabel="Close preview" onPress={() => setPreviewVisible(false)} style={styles.iconButton}>
              <Feather name="x" size={20} color={colors.foreground} />
            </Pressable>
          </View>
          {steps[previewStep] ? (
            <Card>
              <Text style={[styles.previewCount, { color: colors.primary }]}>
                STEP {previewStep + 1} OF {steps.length}
              </Text>
              <SectionTitle>{steps[previewStep].title}</SectionTitle>
              <BodyText>{steps[previewStep].instruction}</BodyText>
              <View style={[styles.expectedBox, { backgroundColor: colors.secondary }]}>
                <SmallLabel>EXPECTED RESULT</SmallLabel>
                <Text style={[styles.expectedText, { color: colors.secondaryForeground }]}>
                  {steps[previewStep].expectedResult}
                </Text>
              </View>
              {previewStep === 0 && images.length ? (
                <ScrollView horizontal contentContainerStyle={styles.previewImages}>
                  {images.map((image) => (
                    <Image key={image.id} source={{ uri: image.uri }} style={styles.previewImage} />
                  ))}
                </ScrollView>
              ) : null}
            </Card>
          ) : null}
          <Text style={[styles.previewGoal, { color: colors.mutedForeground }]}>
            {goal}{successCriteria ? `\n\nSuccess check: ${successCriteria}` : ''}
          </Text>
          <View style={styles.inlineButtons}>
            <ActionButton
              label="Previous"
              secondary
              onPress={() => setPreviewStep((current) => Math.max(0, current - 1))}
              disabled={previewStep === 0}
              style={styles.flexButton}
            />
            <ActionButton
              label={previewStep >= steps.length - 1 ? 'Finish preview' : 'Next step'}
              onPress={() => {
                if (previewStep >= steps.length - 1) setPreviewVisible(false);
                else setPreviewStep((current) => current + 1);
              }}
              style={styles.flexButton}
            />
          </View>
          <Text style={[styles.localNote, { color: colors.mutedForeground }]}>
            This preview is local only. No desktop session or network request is started.
          </Text>
        </View>
      </Modal>

      <Modal
        visible={accountPickerVisible}
        transparent
        animationType="fade"
        onRequestClose={() => setAccountPickerVisible(false)}
      >
        <View style={styles.pickerOverlay}>
          <View style={[styles.pickerSheet, { backgroundColor: colors.card, borderColor: colors.border }]}>
            <View style={styles.listHeader}>
              <SectionTitle>Choose a vault account</SectionTitle>
              <Pressable accessibilityRole="button" onPress={() => setAccountPickerVisible(false)} style={styles.iconButton}>
                <Feather name="x" size={18} color={colors.foreground} />
              </Pressable>
            </View>
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setVaultAccountId(null);
                setAccountPickerVisible(false);
              }}
              style={[styles.pickerItem, { borderColor: colors.border }]}
            >
              <Text style={[styles.accountName, { color: colors.foreground }]}>No account linked</Text>
            </Pressable>
            {accounts.map((account) => (
              <Pressable
                accessibilityRole="button"
                key={account.id}
                onPress={() => {
                  setVaultAccountId(account.id);
                  setAccountPickerVisible(false);
                }}
                style={[styles.pickerItem, { borderColor: colors.border }]}
              >
                <Text style={[styles.accountName, { color: colors.foreground }]}>{account.label}</Text>
                <Text style={[styles.accountDomain, { color: colors.mutedForeground }]}>{account.domain}</Text>
              </Pressable>
            ))}
            {!accounts.length ? <BodyText>No accounts yet. Add one in the vault first.</BodyText> : null}
            <ActionButton
              label="Open app account vault"
              secondary
              onPress={() => {
                setAccountPickerVisible(false);
                router.push('/vault');
              }}
            />
          </View>
        </View>
      </Modal>

      {running ? (
        <Modal visible transparent animationType="fade">
          <View style={styles.runOverlay}>
            <View style={[styles.runCard, { backgroundColor: colors.card, borderColor: colors.border }]}>
              <View style={styles.runHeader}>
                <Text style={[styles.runTitle, { color: colors.foreground }]}>Workflow running</Text>
                <Pressable accessibilityRole="button" accessibilityLabel="Stop workflow run" onPress={stopRun} style={styles.iconButton}>
                  <Feather name="square" size={16} color={colors.primary} />
                </Pressable>
              </View>
              <Text style={[styles.runProgress, { color: colors.mutedForeground }]}>{progress || 'Working…'}</Text>
              {workflowVisionStatus === 'loading' ? (
                <Text style={[styles.localNote, { color: colors.mutedForeground }]}>
                  Downloading or loading the on-device vision model{workflowVisionPercent !== null ? ` · ${workflowVisionPercent}%` : ''}. This model runs on this phone.
                </Text>
              ) : null}
              {workflowVisionStatus === 'error' ? (
                <Text style={[styles.localNote, { color: colors.destructive }]}>
                  On-device vision could not load. Cloud use requires separate approval.
                </Text>
              ) : null}
              {runScreenshot ? (
                <Image source={{ uri: runScreenshot }} resizeMode="contain" style={styles.runImage} />
              ) : null}
              <Text style={[styles.localNote, { color: colors.mutedForeground }]}>
                Screenshots are handled by the on-device model unless you approve a cloud handoff or choose cloud for this run. After the first vault field, all further screenshots are withheld from models. Vault values are never sent to a model.
              </Text>
              <ActionButton label="Stop run" secondary onPress={stopRun} />
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );

  function OptionPill({
    label,
    selected,
    onPress,
    compact = false,
  }: {
    label: string;
    selected: boolean;
    onPress: () => void;
    compact?: boolean;
  }) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={onPress}
        style={[
          styles.optionPill,
          compact ? styles.compactPill : null,
          {
            backgroundColor: selected ? colors.primary : colors.secondary,
            borderColor: selected ? colors.primary : colors.border,
          },
        ]}
      >
        <Text style={[styles.optionText, { color: selected ? colors.primaryForeground : colors.secondaryForeground }]}>
          {label}
        </Text>
      </Pressable>
    );
  }
}

function normalizeImageMimeType(mimeType: string | null | undefined, uri: string): string | null {
  if (mimeType === 'image/jpeg' || mimeType === 'image/png' || mimeType === 'image/webp') return mimeType;
  const path = uri.toLowerCase().split('?')[0];
  if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return 'image/jpeg';
  if (path.endsWith('.png')) return 'image/png';
  if (path.endsWith('.webp')) return 'image/webp';
  return null;
}

function formatHour(hour: number): string {
  const normalized = Math.min(23, Math.max(0, Math.trunc(hour)));
  return `${String(normalized).padStart(2, '0')}:00`;
}

const styles = StyleSheet.create({
  listHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  templateRow: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: 10, borderWidth: 1, borderRadius: 14, padding: 12 },
  templateCopy: { flex: 1, gap: 4 },
  templateTitle: { fontSize: 13, fontWeight: '700' },
  templateSummary: { fontSize: 11, lineHeight: 16 },
  count: { fontSize: 12, fontWeight: '700' },
  newButton: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingVertical: 8, paddingHorizontal: 11, borderRadius: 12 },
  newButtonText: { fontSize: 12, fontWeight: '700' },
  workflowList: { gap: 8, paddingVertical: 2 },
  workflowChip: { maxWidth: 190, paddingHorizontal: 12, paddingVertical: 9, borderRadius: 14, borderWidth: 1 },
  workflowChipText: { fontSize: 12, fontWeight: '700' },
  conversation: { gap: 8 },
  message: { maxWidth: '94%', borderRadius: 14, borderWidth: 1, padding: 10, gap: 4 },
  messageRole: { fontSize: 9, fontWeight: '800', letterSpacing: 1 },
  messageText: { fontSize: 12, lineHeight: 17 },
  inlineButtons: { flexDirection: 'row', gap: 8, flexWrap: 'wrap' },
  flexButton: { flex: 1, minWidth: 120 },
  helper: { fontSize: 11, lineHeight: 16 },
  imageList: { flexDirection: 'row', flexWrap: 'wrap', gap: 9, alignItems: 'center' },
  imageReference: { width: 76, height: 76, borderRadius: 12, borderWidth: 1, overflow: 'hidden' },
  referenceThumb: { width: '100%', height: '100%' },
  removeImage: { position: 'absolute', right: 4, top: 4, width: 23, height: 23, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepEditor: { padding: 12, borderWidth: 1, borderRadius: 15, gap: 8 },
  stepHeader: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  stepNumber: { width: 28, height: 28, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  stepNumberText: { fontSize: 12, fontWeight: '800' },
  stepTitleInput: { flex: 1, minHeight: 43, paddingVertical: 8, fontSize: 13 },
  iconButton: { minWidth: 28, minHeight: 32, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3 },
  optionPill: { borderRadius: 13, borderWidth: 1, paddingVertical: 9, paddingHorizontal: 13, alignItems: 'center', justifyContent: 'center' },
  compactPill: { paddingHorizontal: 9, paddingVertical: 7, minWidth: 39 },
  optionText: { fontSize: 11, fontWeight: '700' },
  scheduleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
  scheduleLabel: { flex: 1, fontSize: 13, fontWeight: '600' },
  hourInput: { width: 80, minHeight: 42, textAlign: 'center' },
  weekdays: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  accountPicker: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 9, borderWidth: 1, borderRadius: 13, paddingHorizontal: 12 },
  accountPickerText: { flex: 1, fontSize: 12, fontWeight: '600' },
  linkText: { fontSize: 12, fontWeight: '700' },
  accountName: { fontSize: 14, fontWeight: '700' },
  accountDomain: { fontSize: 11, lineHeight: 15 },
  notice: { fontSize: 12, lineHeight: 18, paddingHorizontal: 4 },
  actionStack: { gap: 9, paddingBottom: 18 },
  modalScreen: { flex: 1, paddingTop: 60, paddingHorizontal: 20, paddingBottom: 24, justifyContent: 'center', gap: 16 },
  modalHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  modalHeading: { flex: 1, gap: 4 },
  modalEyebrow: { fontSize: 9, fontWeight: '800', letterSpacing: 1.8 },
  modalTitle: { fontSize: 23, fontWeight: '700' },
  previewCount: { fontSize: 10, fontWeight: '800', letterSpacing: 1.2 },
  expectedBox: { padding: 12, borderRadius: 12, gap: 5 },
  expectedText: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
  previewImages: { gap: 8 },
  previewImage: { width: 96, height: 80, borderRadius: 10 },
  previewGoal: { fontSize: 13, lineHeight: 20, textAlign: 'center' },
  localNote: { fontSize: 10, lineHeight: 15, textAlign: 'center' },
  pickerOverlay: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.42)' },
  pickerSheet: { borderTopLeftRadius: 22, borderTopRightRadius: 22, borderWidth: 1, padding: 20, gap: 9 },
  pickerItem: { padding: 12, borderWidth: 1, borderRadius: 12, gap: 4 },
  runOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', alignItems: 'center', justifyContent: 'center', padding: 18 },
  runCard: { width: '100%', maxWidth: 500, borderWidth: 1, borderRadius: 20, padding: 16, gap: 12 },
  runHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  runTitle: { fontSize: 17, fontWeight: '700' },
  runProgress: { fontSize: 12, lineHeight: 17 },
  runImage: { width: '100%', height: 220, borderRadius: 12, backgroundColor: '#111827' },
});
