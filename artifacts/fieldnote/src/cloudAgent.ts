import { TOOL_SCHEMA, executeLocalTool, type ToolResult } from './tools';
import type { AppSettings, RouteName, ToolName } from './types';
import type { SQLiteDatabase } from 'expo-sqlite';
import {
  executeSandboxTask,
  type SandboxTaskResult,
} from '@workspace/api-client-react';

interface CloudMessage {
  role: string;
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

interface CloudResponse {
  choices?: Array<{ message?: CloudMessage }>;
  error?: { message?: string };
}

export interface CloudTurnInput {
  endpoint: string;
  apiKey: string;
  model: string;
  userMessage: string;
  history: Array<{ role: 'user' | 'assistant'; content: string }>;
  memorySummary: string;
  settings: AppSettings;
  db: SQLiteDatabase;
  sandboxApiKey?: string;
}

export interface CloudTurnResult {
  text: string;
  sandboxUsed: boolean;
}

const SANDBOX_TOOL = {
  name: 'run_sandbox_task',
  description:
    'Run one complete command or script in a fresh, temporary Linux sandbox. Internet is disabled. The user approved this one message for Computer mode. Write any files in the current working directory and list up to five relative text-file paths to return for review. The sandbox is destroyed when the task ends.',
  parameters: {
    type: 'object',
    additionalProperties: false,
    properties: {
      command: { type: 'string', description: 'A complete shell command or script for this task.' },
      files: {
        type: 'array',
        items: { type: 'string' },
        maxItems: 5,
        description: 'Relative paths of text files created in the working directory that should be returned.',
      },
    },
    required: ['command'],
  },
} as const;

export async function runCloudTurn(input: CloudTurnInput): Promise<CloudTurnResult> {
  const url = normalizeChatEndpoint(input.endpoint);
  if (!url) throw new Error('Add a cloud endpoint in Settings before using cloud routing.');
  const computerMode = Boolean(input.sandboxApiKey);
  const messages: CloudMessage[] = computerMode
    ? [
        {
          role: 'system',
          content:
            'You are Fieldnote. The user explicitly approved Computer mode for this one message. You received only the current request: no earlier chat, saved memories, notes, calendar, files, or phone data. Use the temporary sandbox only when command execution or file creation is needed. The sandbox has no internet access. Make one complete task call, request any small text files created for review, and do not claim those files persist after the sandbox is destroyed.',
        },
        { role: 'user', content: input.userMessage },
      ]
    : [
        {
          role: 'system',
          content:
            'You are Fieldnote, a concise personal agent. Use only the chat excerpt, memory summary, and tool results provided. Never request or assume access to contacts, photos, or health data. If this endpoint cannot retrieve current web information, say so instead of guessing.',
        },
        { role: 'system', content: `User-approved memory summary:\n${input.memorySummary || 'No saved facts.'}` },
        ...input.history.slice(-12),
        { role: 'user', content: input.userMessage },
      ];
  const tools = computerMode
    ? [{ type: 'function' as const, function: SANDBOX_TOOL }]
    : TOOL_SCHEMA.filter(({ function: definition }) => {
        if (definition.name === 'save_note' || definition.name === 'list_notes') {
          return input.settings.tools.notes;
        }
        if (definition.name === 'create_reminder') return input.settings.tools.reminders;
        if (definition.name === 'list_upcoming_events') return input.settings.tools.calendar;
        return true;
      }).map((tool) => ({ type: tool.type, function: tool.function }));
  let sandboxResult: SandboxTaskResult | null = null;
  let sandboxCallMade = false;

  for (let round = 0; round <= 5; round += 1) {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (input.apiKey.trim()) headers.Authorization = `Bearer ${input.apiKey.trim()}`;
    const response = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: input.model.trim() || 'CLOUD_MODEL',
        messages,
        tools,
        tool_choice: 'auto',
      }),
    });
    const data = (await response.json()) as CloudResponse;
    if (!response.ok) {
      throw new Error(
        data.error?.message || `Cloud endpoint returned ${response.status}.`,
      );
    }
    const message = data.choices?.[0]?.message;
    if (!message) throw new Error('The cloud endpoint returned no assistant message.');
    if (!message.tool_calls?.length) {
      const text = typeof message.content === 'string' && message.content.trim()
        ? message.content.trim()
        : 'The cloud endpoint returned an empty answer.';
      return {
        text: sandboxResult ? appendSandboxReview(text, sandboxResult) : text,
        sandboxUsed: sandboxCallMade,
      };
    }
    if (round === 5) {
      throw new Error('Cloud tool limit reached after five rounds. The turn was stopped.');
    }
    messages.push(message);
    for (const call of message.tool_calls) {
      let result: ToolResult;
      try {
        const name = call.function.name as ToolName | 'run_sandbox_task';
        const args = JSON.parse(call.function.arguments) as Record<string, unknown>;
        if (name === 'run_sandbox_task') {
          if (!computerMode || !input.sandboxApiKey) {
            throw new Error('Computer mode was not enabled for this request.');
          }
          if (sandboxCallMade) {
            throw new Error('Only one fresh sandbox task is allowed per message. Combine the steps into one command.');
          }
          sandboxCallMade = true;
          const command = typeof args.command === 'string' ? args.command.trim() : '';
          if (!command || command.length > 8_000) {
            throw new Error('The sandbox command must be between 1 and 8,000 characters.');
          }
          const files = Array.isArray(args.files)
            ? args.files.filter((file): file is string => typeof file === 'string').slice(0, 5)
            : [];
          sandboxResult = await executeSandboxTask(
            { command, files },
            { headers: { 'X-E2B-API-Key': input.sandboxApiKey } },
          );
          result = {
            ok: sandboxResult.exitCode === 0,
            message: describeSandboxResult(sandboxResult),
            data: sandboxResult,
          };
        } else {
          if (computerMode) {
            throw new Error('Computer mode does not have access to local phone tools.');
          }
          result = await executeLocalTool(input.db, input.settings, name, args);
        }
      } catch (error) {
        result = {
          ok: false,
          message: error instanceof Error ? error.message : 'The local tool failed.',
        };
      }
      messages.push({
        role: 'tool',
        content: JSON.stringify(result),
      });
    }
  }
  throw new Error('The cloud agent stopped before completing the turn.');
}

function normalizeChatEndpoint(endpoint: string): string {
  const value = endpoint.trim().replace(/\/+$/, '');
  if (!value) return '';
  if (value.endsWith('/chat/completions')) return value;
  return `${value}${value.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
}

export function routeLabel(route: RouteName): string {
  if (route === 'local') return 'On device';
  if (route === 'sandbox') return 'Computer';
  return 'Cloud';
}

function describeSandboxResult(result: SandboxTaskResult): string {
  const parts = [
    `Exit code: ${result.exitCode ?? 'timed out'}`,
    result.stdout ? `stdout:\n${result.stdout}` : '',
    result.stderr ? `stderr:\n${result.stderr}` : '',
    ...result.files.map((file) => `File ${file.path}${file.truncated ? ' (truncated)' : ''}:\n${file.content}`),
  ].filter(Boolean);
  return parts.join('\n\n').slice(0, 24_000);
}

function appendSandboxReview(text: string, result: SandboxTaskResult): string {
  const parts = [
    'Temporary computer results — the sandbox was destroyed after this task.',
    `Exit code: ${result.exitCode ?? 'timed out'}`,
    result.stdout ? `Output:\n${result.stdout}` : '',
    result.stderr ? `Errors:\n${result.stderr}` : '',
    result.files.length
      ? `Returned text files:\n${result.files
          .map(
            (file) =>
              `${file.path}${file.truncated ? ' (truncated)' : ''}\n${file.content}`,
          )
          .join('\n\n')}`
      : '',
  ].filter(Boolean);
  return `${text}\n\n${parts.join('\n\n')}`;
}