export type RouteName = 'local' | 'cloud' | 'sandbox';
export type ToolName =
  | 'save_note'
  | 'list_notes'
  | 'create_reminder'
  | 'list_upcoming_events'
  | 'remember'
  | 'forget'
  | 'list_memories';
export type ToolKey = 'notes' | 'reminders' | 'calendar';

export interface AgentMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  createdAt: string;
  route?: RouteName;
  reason?: string;
}

export interface MemoryFact {
  id: string;
  fact: string;
  createdAt: string;
}

export interface Note {
  id: string;
  title: string;
  body: string;
  createdAt: string;
}

export interface Reminder {
  id: string;
  title: string;
  whenIso: string;
  notificationId: string | null;
  done: boolean;
  createdAt: string;
}

export interface ToolPermissions {
  notes: boolean;
  reminders: boolean;
  calendar: boolean;
  sandbox: boolean;
}

export interface AppSettings {
  tools: ToolPermissions;
  forceLocal: boolean;
  cloudEndpoint: string;
  cloudModel: string;
  modelUrl: string;
  modelSha256: string;
  hasOnboarded: boolean;
}

export interface RouteDecision {
  route: RouteName;
  reason: string;
  confidence: number;
}

export interface ModelDownloadState {
  status: 'not-installed' | 'downloading' | 'paused' | 'ready' | 'error';
  progress: number;
  fileSizeBytes: number | null;
  error: string | null;
}

export const DEFAULT_SETTINGS: AppSettings = {
  tools: { notes: false, reminders: false, calendar: false, sandbox: false },
  forceLocal: false,
  cloudEndpoint: '',
  cloudModel: process.env.EXPO_PUBLIC_CLOUD_MODEL || 'CLOUD_MODEL',
  modelUrl:
    process.env.EXPO_PUBLIC_LOCAL_MODEL_URL ||
    'https://huggingface.co/software-mansion/react-native-executorch-gemma-4/resolve/v0.9.0/e2b/xnnpack/gemma_4_e2b_xnnpack_8da4w.pte',
  modelSha256:
    process.env.EXPO_PUBLIC_MODEL_SHA256 ||
    'f0abfce95c3341a90155489792e69a60dde3d14eb7a5f90b7c0af52a20394878',
  hasOnboarded: false,
};

export function createId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}