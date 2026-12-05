import type { SQLiteDatabase } from 'expo-sqlite';
import type {
  WorkflowDraft,
  WorkflowImageReference,
  WorkflowMessage,
  WorkflowRecord,
  WorkflowRepeat,
} from './workflowTypes';

interface WorkflowRow {
  id: string;
  title: string;
  goal: string;
  platform: string;
  success_criteria: string;
  steps_json: string;
  images_json: string;
  conversation_json: string;
  repeat_mode: string;
  reminder_hour: number;
  reminder_weekday: number;
  vault_account_id: string | null;
  notification_id: string | null;
  last_run_at: string | null;
  last_run_summary: string | null;
  updated_at: string;
}

export async function readWorkflows(db: SQLiteDatabase): Promise<WorkflowRecord[]> {
  const rows = await db.getAllAsync<WorkflowRow>(
    'SELECT * FROM workflows ORDER BY updated_at DESC',
  );
  return rows.map(parseWorkflowRow);
}

export async function saveWorkflow(db: SQLiteDatabase, workflow: WorkflowRecord): Promise<void> {
  await db.runAsync(
    `INSERT INTO workflows (
      id, title, goal, platform, success_criteria, steps_json, images_json,
      conversation_json, repeat_mode, reminder_hour, reminder_weekday,
      vault_account_id, notification_id, last_run_at, last_run_summary, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET
      title = excluded.title,
      goal = excluded.goal,
      platform = excluded.platform,
      success_criteria = excluded.success_criteria,
      steps_json = excluded.steps_json,
      images_json = excluded.images_json,
      conversation_json = excluded.conversation_json,
      repeat_mode = excluded.repeat_mode,
      reminder_hour = excluded.reminder_hour,
      reminder_weekday = excluded.reminder_weekday,
      vault_account_id = excluded.vault_account_id,
      notification_id = excluded.notification_id,
      last_run_at = excluded.last_run_at,
      last_run_summary = excluded.last_run_summary,
      updated_at = excluded.updated_at`,
    workflow.id,
    workflow.title,
    workflow.goal,
    workflow.platform,
    workflow.successCriteria,
    JSON.stringify(workflow.steps),
    JSON.stringify(workflow.images),
    JSON.stringify(workflow.conversation),
    workflow.repeat,
    workflow.reminderHour,
    workflow.reminderWeekday,
    workflow.vaultAccountId,
    workflow.notificationId,
    workflow.lastRunAt,
    workflow.lastRunSummary,
    workflow.updatedAt,
  );
}

export async function removeWorkflow(db: SQLiteDatabase, id: string): Promise<void> {
  await db.runAsync('DELETE FROM workflows WHERE id = ?', id);
}

export async function recordWorkflowRun(
  db: SQLiteDatabase,
  id: string,
  summary: string,
): Promise<void> {
  const updatedAt = new Date().toISOString();
  await db.runAsync(
    'UPDATE workflows SET last_run_at = ?, last_run_summary = ?, updated_at = ? WHERE id = ?',
    updatedAt,
    summary.slice(0, 1_200),
    updatedAt,
    id,
  );
}

function parseWorkflowRow(row: WorkflowRow): WorkflowRecord {
  const platform = row.platform === 'desktop' ? 'desktop' : row.platform === 'browser' ? 'browser' : null;
  const repeat = isWorkflowRepeat(row.repeat_mode) ? row.repeat_mode : null;
  if (!platform || !repeat) throw new Error('A saved workflow contains an unsupported platform or schedule.');
  return {
    id: row.id,
    title: row.title,
    goal: row.goal,
    platform,
    successCriteria: row.success_criteria,
    steps: parseJson(row.steps_json, 'steps'),
    images: parseJson(row.images_json, 'image references'),
    conversation: parseJson(row.conversation_json, 'Studio conversation'),
    repeat,
    reminderHour: row.reminder_hour,
    reminderWeekday: row.reminder_weekday,
    vaultAccountId: row.vault_account_id,
    notificationId: row.notification_id,
    lastRunAt: row.last_run_at,
    lastRunSummary: row.last_run_summary,
    updatedAt: row.updated_at,
  };
}

function parseJson<T>(value: string, field: string): T {
  try {
    return JSON.parse(value) as T;
  } catch {
    throw new Error(`A saved workflow has unreadable ${field}.`);
  }
}

function isWorkflowRepeat(value: string): value is WorkflowRepeat {
  return value === 'manual' || value === 'daily' || value === 'weekly';
}

export type { WorkflowDraft, WorkflowImageReference, WorkflowMessage };
