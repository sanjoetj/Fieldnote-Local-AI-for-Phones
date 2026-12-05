import type { ToolName } from './types';
import { parseToolRequest } from './tools';

export const LOCAL_SYSTEM_PROMPT = `You run on the user's phone. Be brief.
Use tools for notes, reminders, calendar, and memory. Do not invent tool results.
If the task needs the web, long planning, or more than 3 steps, reply with exactly:
{"escalate":true,"reason":"..."}
Otherwise answer directly or with a tool call.`;

export interface ToolCallPayload {
  name: ToolName;
  arguments: Record<string, unknown>;
}

export function mockLocalOutput(
  userMessage: string,
  toolResult?: string,
): string {
  if (toolResult !== undefined) {
    return toolResult;
  }
  const tool = parseToolRequest(userMessage);
  if (tool) {
    return JSON.stringify({ tool_call: { name: tool.name, arguments: tool.args } });
  }
  if (/\b(search (?:the )?web|browse|current|latest|plan|codebase)\b/i.test(userMessage)) {
    return JSON.stringify({
      escalate: true,
      reason: 'This needs fresh information or multi-step work.',
    });
  }
  const rewrite = userMessage.match(/(?:rewrite|rephrase)(?: this)?\s*[:—-]?\s*(.+)/i);
  if (rewrite) {
    const clean = rewrite[1]
      .replace(/\s+/g, ' ')
      .replace(/\bi'm\b/gi, 'I am')
      .replace(/\bdon't\b/gi, 'do not')
      .replace(/\bcan't\b/gi, 'cannot')
      .trim();
    return `Here’s a clearer version:\n\n${clean}`;
  }
  const summary = userMessage.match(/summari[sz]e(?: this)?\s*[:—-]?\s*(.+)/i);
  if (summary) {
    const firstSentence = summary[1].trim().split(/(?<=[.!?])\s+/)[0];
    return `Short summary: ${firstSentence}`;
  }
  if (/\btranslate\b/i.test(userMessage)) {
    return 'Translation stays on device. The demo runtime does not include the language model yet, so it cannot translate this accurately.';
  }
  if (/\bremind me to\b/i.test(userMessage)) {
    return 'Please include a supported time, such as “tomorrow at 3 pm,” and make sure Reminders is enabled in Tools.';
  }
  return 'The local preview is ready for notes, reminders, calendar, and memory. For open-ended answers, connect the on-device model or configure a cloud endpoint.';
}

export function parseLocalOutput(raw: string):
  | { kind: 'tool'; call: ToolCallPayload }
  | { kind: 'escalate'; reason: string }
  | { kind: 'text'; text: string } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'text', text: raw };
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return { kind: 'text', text: raw };
  }
  const record = parsed as Record<string, unknown>;
  if (record.escalate === true) {
    return {
      kind: 'escalate',
      reason:
        typeof record.reason === 'string' ? record.reason : 'The local model requested cloud help.',
    };
  }
  if (typeof record.tool_call === 'object' && record.tool_call !== null) {
    const call = record.tool_call as Record<string, unknown>;
    if (
      typeof call.name === 'string' &&
      isToolName(call.name) &&
      typeof call.arguments === 'object' &&
      call.arguments !== null
    ) {
      return {
        kind: 'tool',
        call: { name: call.name, arguments: call.arguments as Record<string, unknown> },
      };
    }
    throw new Error('The local model returned an invalid tool call.');
  }
  return { kind: 'text', text: raw };
}

export function isToolName(value: string): value is ToolName {
  return [
    'save_note',
    'list_notes',
    'create_reminder',
    'list_upcoming_events',
    'remember',
    'forget',
    'list_memories',
  ].includes(value);
}