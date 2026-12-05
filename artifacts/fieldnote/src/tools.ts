import * as Calendar from 'expo-calendar';
import * as Notifications from 'expo-notifications';
import type { SQLiteDatabase } from 'expo-sqlite';
import type { AppSettings, ToolName } from './types';
import { createId } from './types';

export const TOOL_SCHEMA = [
  {
    type: 'function',
    function: {
      name: 'save_note',
      description: 'Save a private note on this phone.',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' }, body: { type: 'string' } },
        required: ['title', 'body'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_notes',
      description: 'Find saved notes by an optional text query.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'create_reminder',
      description: 'Save a reminder and schedule a local notification.',
      parameters: {
        type: 'object',
        properties: { title: { type: 'string' }, when_iso: { type: 'string' } },
        required: ['title', 'when_iso'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_upcoming_events',
      description: 'Read upcoming events from the device calendar.',
      parameters: {
        type: 'object',
        properties: { days: { type: 'number' } },
        required: ['days'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'remember',
      description: 'Store one user-approved fact in private local memory.',
      parameters: {
        type: 'object',
        properties: { fact: { type: 'string' } },
        required: ['fact'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'forget',
      description: 'Remove an exact fact from private local memory.',
      parameters: {
        type: 'object',
        properties: { fact: { type: 'string' } },
        required: ['fact'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'list_memories',
      description: 'List private local memories, optionally filtered by a query.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string' } },
      },
    },
  },
] as const;

export interface ToolResult {
  ok: boolean;
  message: string;
  data?: unknown;
}

function requireToolEnabled(settings: AppSettings, key: 'notes' | 'reminders' | 'calendar') {
  if (!settings.tools[key]) {
    throw new Error(`${key[0].toUpperCase()}${key.slice(1)} is off. Turn it on in Tools first.`);
  }
}

export async function executeLocalTool(
  db: SQLiteDatabase,
  settings: AppSettings,
  name: ToolName,
  args: Record<string, unknown>,
): Promise<ToolResult> {
  const now = new Date().toISOString();
  if (name === 'save_note') {
    requireToolEnabled(settings, 'notes');
    const title = String(args.title ?? '').trim();
    const body = String(args.body ?? '').trim();
    if (!title || !body) throw new Error('A note needs both a title and some text.');
    const id = createId();
    await db.runAsync(
      'INSERT INTO notes (id, title, body, created_at) VALUES (?, ?, ?, ?)',
      id,
      title,
      body,
      now,
    );
    return { ok: true, message: `Saved “${title}” to Notes.` };
  }
  if (name === 'list_notes') {
    requireToolEnabled(settings, 'notes');
    const query = String(args.query ?? '').trim();
    const rows = query
      ? await db.getAllAsync<{ title: string; body: string }>(
          'SELECT title, body FROM notes WHERE title LIKE ? OR body LIKE ? ORDER BY created_at DESC LIMIT 10',
          `%${query}%`,
          `%${query}%`,
        )
      : await db.getAllAsync<{ title: string; body: string }>(
          'SELECT title, body FROM notes ORDER BY created_at DESC LIMIT 10',
        );
    return {
      ok: true,
      message: rows.length
        ? rows.map((row) => `• ${row.title}: ${row.body}`).join('\n')
        : 'No matching notes yet.',
      data: rows,
    };
  }
  if (name === 'create_reminder') {
    requireToolEnabled(settings, 'reminders');
    const title = String(args.title ?? '').trim();
    const whenIso = String(args.when_iso ?? '');
    const when = new Date(whenIso);
    if (!title || Number.isNaN(when.getTime()) || when.getTime() <= Date.now()) {
      throw new Error('Give the reminder a title and a future date/time.');
    }
    let notificationId: string | null = null;
    let notificationNote = '';
    try {
      const current = await Notifications.getPermissionsAsync();
      const permission = current.granted ? current : await Notifications.requestPermissionsAsync();
      if (permission.granted) {
        notificationId = await Notifications.scheduleNotificationAsync({
          content: { title: 'Fieldnote reminder', body: title },
          trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: when },
        });
      } else {
        notificationNote = ' Notifications are off, so it will appear in Fieldnote only.';
      }
    } catch {
      notificationNote = ' Notifications are not available here, so it will appear in Fieldnote only.';
    }
    const id = createId();
    await db.runAsync(
      'INSERT INTO reminders (id, title, when_iso, notification_id, done, created_at) VALUES (?, ?, ?, ?, 0, ?)',
      id,
      title,
      when.toISOString(),
      notificationId,
      now,
    );
    return {
      ok: true,
      message: `Reminder set for ${when.toLocaleString()}.${notificationNote}`,
    };
  }
  if (name === 'list_upcoming_events') {
    requireToolEnabled(settings, 'calendar');
    const permission = await Calendar.getCalendarPermissions();
    const granted = permission.granted
      ? permission
      : await Calendar.requestCalendarPermissions();
    if (!granted.granted) throw new Error('Calendar access was not granted.');
    const days = Math.max(1, Math.min(30, Number(args.days) || 7));
    const calendars = await Calendar.getCalendars(Calendar.EntityTypes.EVENT);
    const start = new Date();
    const end = new Date(start.getTime() + days * 24 * 60 * 60 * 1000);
    const events = await Calendar.listEvents(
      calendars.map((calendar) => calendar.id),
      start,
      end,
    );
    const list = events
      .filter((event) => event.startDate)
      .sort(
        (left, right) =>
          new Date(left.startDate).getTime() - new Date(right.startDate).getTime(),
      )
      .slice(0, 20)
      .map((event) => `${new Date(event.startDate).toLocaleString()} — ${event.title}`);
    return {
      ok: true,
      message: list.length ? list.join('\n') : `No events in the next ${days} days.`,
      data: list,
    };
  }
  if (name === 'remember') {
    const fact = String(args.fact ?? '').trim();
    if (!fact) throw new Error('I need a fact to remember.');
    await db.runAsync(
      'INSERT OR IGNORE INTO memories (id, fact, created_at) VALUES (?, ?, ?)',
      createId(),
      fact,
      now,
    );
    return { ok: true, message: `I’ll remember: ${fact}` };
  }
  if (name === 'forget') {
    const fact = String(args.fact ?? '').trim();
    if (!fact) throw new Error('Tell me which fact to forget.');
    const result = await db.runAsync('DELETE FROM memories WHERE fact = ? COLLATE NOCASE', fact);
    return {
      ok: true,
      message: result.changes ? `Forgot: ${fact}` : `I couldn’t find that exact memory.`,
    };
  }
  if (name === 'list_memories') {
    const query = String(args.query ?? '').trim();
    const rows = query
      ? await db.getAllAsync<{ fact: string }>(
          'SELECT fact FROM memories WHERE fact LIKE ? ORDER BY created_at DESC LIMIT 30',
          `%${query}%`,
        )
      : await db.getAllAsync<{ fact: string }>(
          'SELECT fact FROM memories ORDER BY created_at DESC LIMIT 30',
        );
    return {
      ok: true,
      message: rows.length ? rows.map((row) => `• ${row.fact}`).join('\n') : 'No memories stored yet.',
      data: rows.map((row) => row.fact),
    };
  }
  throw new Error(`Unknown local tool: ${name}`);
}

export function parseToolRequest(text: string): { name: ToolName; args: Record<string, unknown> } | null {
  const source = text.trim();
  const remember = source.match(/^(?:please )?remember(?: that)?\s+(.+)$/i);
  if (remember && !/what did i ask you to remember|what do you remember/i.test(source)) {
    return { name: 'remember', args: { fact: remember[1].trim() } };
  }
  const forget = source.match(/^(?:please )?forget(?: that)?\s+(.+)$/i);
  if (forget) return { name: 'forget', args: { fact: forget[1].trim() } };
  if (/\bwhat did i ask you to remember\b|\bwhat do you remember\b/i.test(source)) {
    return { name: 'list_memories', args: { query: '' } };
  }
  const note = source.match(/^(?:please )?(?:save|write|add) (?:a )?note(?: called| titled|:)?\s*(.+)$/i);
  if (note) {
    const [titlePart, ...bodyParts] = note[1].split(/\s+(?:about|:)\s+/i);
    const body = bodyParts.join(': ').trim() || titlePart.trim();
    const title = bodyParts.length ? titlePart.trim() : titlePart.trim().slice(0, 48);
    return { name: 'save_note', args: { title, body } };
  }
  if (/\b(list|show|find|search)\b.*\bnotes?\b|\bmy notes\b/i.test(source)) {
    const query = source.match(/\babout\s+(.+)/i)?.[1] ?? '';
    return { name: 'list_notes', args: { query } };
  }
  if (/\b(calendar|upcoming events|what'?s on)\b/i.test(source)) {
    return { name: 'list_upcoming_events', args: { days: 7 } };
  }
  const reminder = source.match(/\bremind me to\s+(.+?)\s+(?:at|on)\s+(.+)$/i);
  if (reminder) {
    const when = parseReminderTime(reminder[2]);
    if (when) return { name: 'create_reminder', args: { title: reminder[1], when_iso: when.toISOString() } };
  }
  return null;
}

function parseReminderTime(value: string): Date | null {
  const date = new Date();
  const lower = value.toLowerCase();
  if (lower.includes('tomorrow')) date.setDate(date.getDate() + 1);
  else if (!lower.includes('today')) return null;
  const time = lower.match(/(\d{1,2})(?::(\d{2}))?\s*(am|pm)?/);
  if (!time) return null;
  let hour = Number(time[1]);
  const minute = Number(time[2] ?? 0);
  if (time[3] === 'pm' && hour < 12) hour += 12;
  if (time[3] === 'am' && hour === 12) hour = 0;
  date.setHours(hour, minute, 0, 0);
  return date.getTime() > Date.now() ? date : null;
}