import type { SQLiteDatabase } from 'expo-sqlite';
import type { AgentMessage, MemoryFact, Note, Reminder, RouteName } from './types';

export async function initializeDatabase(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY NOT NULL,
      role TEXT NOT NULL,
      content TEXT NOT NULL,
      route TEXT,
      reason TEXT,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS memories (
      id TEXT PRIMARY KEY NOT NULL,
      fact TEXT NOT NULL UNIQUE COLLATE NOCASE,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS notes (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS reminders (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      when_iso TEXT NOT NULL,
      notification_id TEXT,
      done INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS router_log (
      id TEXT PRIMARY KEY NOT NULL,
      route TEXT NOT NULL,
      reason TEXT NOT NULL,
      latency_ms INTEGER NOT NULL,
      token_estimate INTEGER NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workflows (
      id TEXT PRIMARY KEY NOT NULL,
      title TEXT NOT NULL,
      goal TEXT NOT NULL,
      platform TEXT NOT NULL,
      success_criteria TEXT NOT NULL,
      steps_json TEXT NOT NULL,
      images_json TEXT NOT NULL,
      conversation_json TEXT NOT NULL,
      repeat_mode TEXT NOT NULL DEFAULT 'manual',
      reminder_hour INTEGER NOT NULL DEFAULT 9,
      reminder_weekday INTEGER NOT NULL DEFAULT 2,
      vault_account_id TEXT,
      notification_id TEXT,
      last_run_at TEXT,
      last_run_summary TEXT,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS vault_accounts (
      id TEXT PRIMARY KEY NOT NULL,
      label TEXT NOT NULL,
      domain TEXT NOT NULL,
      require_biometrics INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
}

type RawMessage = {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  route: RouteName | null;
  reason: string | null;
  created_at: string;
};

export async function readMessages(db: SQLiteDatabase): Promise<AgentMessage[]> {
  const rows = await db.getAllAsync<RawMessage>(
    'SELECT * FROM messages ORDER BY created_at ASC',
  );
  return rows.map((row) => ({
    id: row.id,
    role: row.role,
    content: row.content,
    route: row.route ?? undefined,
    reason: row.reason ?? undefined,
    createdAt: row.created_at,
  }));
}

export async function readMemories(db: SQLiteDatabase): Promise<MemoryFact[]> {
  const rows = await db.getAllAsync<{ id: string; fact: string; created_at: string }>(
    'SELECT * FROM memories ORDER BY created_at DESC',
  );
  return rows.map((row) => ({ id: row.id, fact: row.fact, createdAt: row.created_at }));
}

export async function readNotes(db: SQLiteDatabase): Promise<Note[]> {
  const rows = await db.getAllAsync<{
    id: string;
    title: string;
    body: string;
    created_at: string;
  }>('SELECT * FROM notes ORDER BY created_at DESC');
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    body: row.body,
    createdAt: row.created_at,
  }));
}

export async function readReminders(db: SQLiteDatabase): Promise<Reminder[]> {
  const rows = await db.getAllAsync<{
    id: string;
    title: string;
    when_iso: string;
    notification_id: string | null;
    done: number;
    created_at: string;
  }>('SELECT * FROM reminders ORDER BY when_iso ASC');
  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    whenIso: row.when_iso,
    notificationId: row.notification_id,
    done: row.done === 1,
    createdAt: row.created_at,
  }));
}

export async function logRoute(
  db: SQLiteDatabase,
  route: RouteName,
  reason: string,
  latencyMs: number,
  tokenEstimate: number,
): Promise<void> {
  await db.runAsync(
    'INSERT INTO router_log (id, route, reason, latency_ms, token_estimate, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    route,
    reason,
    latencyMs,
    tokenEstimate,
    new Date().toISOString(),
  );
}

export async function getRouterStats(db: SQLiteDatabase): Promise<{
  local: number;
  cloud: number;
  sandbox: number;
  totalTokens: number;
}> {
  const row = await db.getFirstAsync<{
    local_count: number;
    cloud_count: number;
    sandbox_count: number;
    total_tokens: number;
  }>(
    `SELECT
      COALESCE(SUM(CASE WHEN route = 'local' THEN 1 ELSE 0 END), 0) AS local_count,
      COALESCE(SUM(CASE WHEN route = 'cloud' THEN 1 ELSE 0 END), 0) AS cloud_count,
      COALESCE(SUM(CASE WHEN route = 'sandbox' THEN 1 ELSE 0 END), 0) AS sandbox_count,
      COALESCE(SUM(token_estimate), 0) AS total_tokens
     FROM router_log`,
  );
  return {
    local: row?.local_count ?? 0,
    cloud: row?.cloud_count ?? 0,
    sandbox: row?.sandbox_count ?? 0,
    totalTokens: row?.total_tokens ?? 0,
  };
}