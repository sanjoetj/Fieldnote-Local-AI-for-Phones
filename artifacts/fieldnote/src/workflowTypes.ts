export type WorkflowPlatform = 'browser' | 'desktop';
export type WorkflowRepeat = 'manual' | 'daily' | 'weekly';
export type WorkflowSecretField = 'username' | 'password';
export type WorkflowRunMode = 'local' | 'cloud';

export interface WorkflowVisionFrame {
  rgbBase64?: string;
  rgbData?: Uint8Array;
  width: 512;
  height: 512;
  format: 'rgb';
}

export interface WorkflowVisionImage {
  label: string;
  frame: WorkflowVisionFrame;
}

export interface LocalWorkflowModelRequest {
  prompt: string;
  images: WorkflowVisionImage[];
  maxNewTokens?: number;
}

export type LocalWorkflowGenerator = (
  request: LocalWorkflowModelRequest,
) => Promise<string>;

export interface WorkflowStep {
  id: string;
  title: string;
  instruction: string;
  expectedResult: string;
}

export interface WorkflowMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface WorkflowImageReference {
  id: string;
  uri: string;
  mimeType: string;
}

export interface WorkflowImageForModel {
  mimeType: string;
  base64: string;
}

export interface WorkflowDraft {
  title: string;
  goal: string;
  platform: WorkflowPlatform;
  successCriteria: string;
  steps: WorkflowStep[];
}

export interface WorkflowRecord extends WorkflowDraft {
  id: string;
  images: WorkflowImageReference[];
  conversation: WorkflowMessage[];
  repeat: WorkflowRepeat;
  reminderHour: number;
  reminderWeekday: number;
  vaultAccountId: string | null;
  notificationId: string | null;
  lastRunAt: string | null;
  lastRunSummary: string | null;
  updatedAt: string;
}

export interface WorkflowVaultAccount {
  id: string;
  label: string;
  domain: string;
  requireBiometrics: boolean;
}

export interface WorkflowDraftRequest {
  prompt: string;
  conversation: WorkflowMessage[];
  images: WorkflowImageForModel[];
}

export interface WorkflowRunCallbacks {
  getSecret: (field: WorkflowSecretField) => Promise<string>;
  onProgress: (message: string, screenshot?: string) => void;
  confirmVaultFill: (
    field: WorkflowSecretField,
    account: WorkflowVaultAccount,
  ) => Promise<boolean>;
  confirmExternalChange: (reason: string) => Promise<boolean>;
  confirmCloudFallback?: (reason: string) => Promise<boolean>;
  onCloudFallback?: () => void;
  signal?: AbortSignal;
}
