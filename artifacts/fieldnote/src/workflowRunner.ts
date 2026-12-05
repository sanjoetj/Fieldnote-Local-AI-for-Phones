import {
  normalizeDesktopImage,
  performDesktopAction,
  startDesktopSession,
  stopDesktopSession,
} from '@workspace/api-client-react';
import { createId } from './types';
import type {
  LocalWorkflowGenerator,
  WorkflowImageForModel,
  WorkflowRunMode,
  WorkflowRecord,
  WorkflowRunCallbacks,
  WorkflowVaultAccount,
  WorkflowVisionFrame,
  WorkflowVisionImage,
} from './workflowTypes';
import { createImageMessage, fetchCompletion, normalizeChatEndpoint } from './workflowAI';

interface AgentMessage {
  role: string;
  content?: string | Array<Record<string, unknown>> | null;
  tool_call_id?: string;
  tool_calls?: Array<{
    id: string;
    type: 'function';
    function: { name: string; arguments: string };
  }>;
}

interface DesktopActionResponse {
  screenshot: string | null;
  width: number;
  height: number;
  visionFrame?: WorkflowVisionFrame;
}

const LOCAL_RUN_SYSTEM_PROMPT = `You are Fieldnote's on-device computer-use agent. Carry out only the saved workflow shown by the user for this approved run. The phone's local vision model interprets the screenshots; do not request cloud help unless you cannot complete a step.
Never ask for, infer, repeat, or place account secrets in chat or tool arguments. When a linked app login is needed, call fill_vault_field with the requested username/password field. The app asks before each entry and injects the secret into the focused desktop field. Do not use type_text for secrets.
After the first vault field is filled, all further screenshots and reference images are withheld from the model for the rest of the run. Do not request cloud help after that point.
Follow saved steps in order and verify expected results. The current desktop screenshot is a 512x512 image with white letterboxing; use coordinates in that image and the app will map them to desktop pixels. Before any action that submits, purchases, posts, deletes, sends, or otherwise changes external data, call request_external_confirmation and wait for approval. If declined, stop.
Open only public websites. Never navigate to a private address, internal service, or device network. Do not use terminal commands.
Return exactly one JSON object with either {"tool_call":{"name":"...","arguments":{...}}}, {"complete":{"summary":"..."}}, or {"cannot_complete":"short reason"}. Use only the listed desktop actions and call complete only after verifying the saved success criteria.`;

const CLOUD_RUN_SYSTEM_PROMPT = `You are Fieldnote Workflow Studio's computer-use agent. Carry out only the saved workflow shown by the user for this approved run.
You may interact with a temporary E2B desktop with public internet access. It is destroyed when the run ends. Fieldnote sends only this workflow, its selected reference images, the linked account's label/domain, and current desktop screenshots; it does not send main-chat history, saved memories, notes, or other phone data.
Never ask for, infer, repeat, or place account secrets in chat or tool arguments. When a linked app login is needed, call fill_vault_field with the requested username/password field; the app asks the user before each entry and injects the secret into the desktop. Do not use type_text for secrets.
After the first vault field is filled, all further desktop screenshots are withheld from the model for the rest of the run so account identifiers cannot leak from later screens.
Follow the saved steps in order and verify expected results. Use screenshots and visual reasoning; screen coordinates are pixels in the screenshot. Do not use terminal commands. Before any action that submits, purchases, posts, deletes, sends, or otherwise changes data outside the temporary desktop, call request_external_confirmation and wait for approval. If approval is declined, stop.
Open only public websites. Never navigate to a private address, internal service, or device network.
If the workflow cannot be completed, explain the blocker and stop. Call complete only after checking the saved success criteria.`;

const DESKTOP_TOOLS = [
  tool('click', 'Click a visible point on the desktop.', {
    x: { type: 'integer' }, y: { type: 'integer' },
  }, ['x', 'y']),
  tool('double_click', 'Double click a visible point on the desktop.', {
    x: { type: 'integer' }, y: { type: 'integer' },
  }, ['x', 'y']),
  tool('right_click', 'Right click a visible point on the desktop.', {
    x: { type: 'integer' }, y: { type: 'integer' },
  }, ['x', 'y']),
  tool('type_text', 'Type ordinary non-secret text into the focused control.', {
    text: { type: 'string' },
  }, ['text']),
  tool('press', 'Press a keyboard key or modifier combination such as ENTER or CTRL+A.', {
    key: { type: 'string' },
  }, ['key']),
  tool('scroll', 'Scroll the desktop view.', {
    direction: { type: 'string', enum: ['up', 'down'] },
    amount: { type: 'integer', minimum: 1, maximum: 10 },
  }, ['direction']),
  tool('open_url', 'Open a public HTTP or HTTPS website in the desktop browser.', {
    url: { type: 'string' },
  }, ['url']),
  tool('wait', 'Wait briefly for the current page or app to settle.', {
    seconds: { type: 'integer', minimum: 1, maximum: 10 },
  }, []),
  tool('request_external_confirmation', 'Ask the user before an external change, such as sending, posting, buying, or deleting.', {
    reason: { type: 'string' },
  }, ['reason']),
  tool('complete', 'Finish the workflow after verifying its success criteria.', {
    summary: { type: 'string' },
  }, ['summary']),
];

const VAULT_TOOL = tool(
  'fill_vault_field',
  'Fill a selected app account username or password directly into a focused login field. The secret is never returned to the model.',
  {
    field: { type: 'string', enum: ['username', 'password'] },
  },
  ['field'],
);

export async function runWorkflowAgent(input: {
  endpoint?: string;
  apiKey?: string;
  e2bApiKey: string;
  model?: string;
  mode?: WorkflowRunMode;
  forceLocal?: boolean;
  localGenerator?: LocalWorkflowGenerator;
  workflow: WorkflowRecord;
  images: WorkflowImageForModel[];
  vaultAccount: WorkflowVaultAccount | null;
  callbacks: WorkflowRunCallbacks;
}): Promise<string> {
  const requestedMode = input.mode ?? 'cloud';
  const url = normalizeChatEndpoint(input.endpoint ?? '');
  if (requestedMode === 'cloud' && !url) {
    throw new Error('Add a cloud endpoint in Settings before choosing a cloud workflow run.');
  }
  if (requestedMode === 'cloud' && input.forceLocal) {
    throw new Error('Force local is on, so this workflow cannot use a cloud model.');
  }
  if (requestedMode === 'local' && !input.localGenerator) {
    throw new Error('The on-device vision model is not ready.');
  }
  if (!input.e2bApiKey.trim()) throw new Error('Save an E2B API key in Settings before running a workflow.');
  const headers = { 'X-E2B-API-Key': input.e2bApiKey };
  let activeMode = requestedMode;
  const session = await startDesktopSession(
    { application: input.workflow.platform, includeVision: activeMode === 'local' },
    { headers, signal: input.callbacks.signal },
  );
  try {
    const screenshotUri = `data:image/png;base64,${session.screenshot}`;
    let latestScreenshotBase64: string | null = session.screenshot;
    let latestVisionFrame = session.visionFrame;
    input.callbacks.onProgress('Temporary desktop is ready.', screenshotUri);

    const accountSummary = input.vaultAccount
      ? `Selected vault account: ${input.vaultAccount.label}${input.vaultAccount.domain ? ` (${input.vaultAccount.domain})` : ''}.`
      : 'No app account is linked.';
    const workflowText = [
      `Workflow: ${input.workflow.title}`,
      `Goal: ${input.workflow.goal}`,
      `Target: ${input.workflow.platform}`,
      `Success criteria: ${input.workflow.successCriteria}`,
      accountSummary,
      'Saved steps:',
      ...input.workflow.steps.map((step, index) =>
        `${index + 1}. ${step.title}: ${step.instruction} Expected result: ${step.expectedResult}`,
      ),
    ].join('\n');

    const messages: AgentMessage[] = [{
      role: 'system',
      content: activeMode === 'local' ? LOCAL_RUN_SYSTEM_PROMPT : CLOUD_RUN_SYSTEM_PROMPT,
    }];
    if (activeMode === 'cloud') {
      const content = createImageMessage(workflowText, input.images);
      content.push({ type: 'text', text: 'Current desktop screenshot:' });
      content.push({ type: 'image_url', image_url: { url: screenshotUri } });
      messages.push({ role: 'user', content });
    } else {
      messages.push({ role: 'user', content: workflowText });
    }
    let vaultValueWasEntered = false;
    let desktopWidth = session.width;
    let desktopHeight = session.height;
    const tools = [
      ...DESKTOP_TOOLS,
      ...(input.vaultAccount ? [VAULT_TOOL] : []),
    ];
    let actionCount = 0;

    const requestCloudFallback = async (reason: string): Promise<void> => {
      if (activeMode !== 'local') return;
      if (vaultValueWasEntered) {
        throw new Error(
          'The on-device model could not continue. Cloud handoff was blocked because screenshots are withheld after a vault value is entered.',
        );
      }
      if (input.forceLocal || !url) {
        throw new Error(`The on-device model could not continue: ${reason}. Cloud fallback is unavailable.`);
      }
      const approved = await input.callbacks.confirmCloudFallback?.(reason);
      if (!approved) throw new Error('Stopped before sending this workflow or its screenshots to the cloud model.');
      if (!latestScreenshotBase64) {
        throw new Error('The latest screenshot is unavailable, so the cloud model cannot safely continue.');
      }
      input.callbacks.onCloudFallback?.();
      activeMode = 'cloud';
      messages[0] = { role: 'system', content: CLOUD_RUN_SYSTEM_PROMPT };
      const content = createImageMessage(
        `Continue this approved workflow from its current desktop state. The on-device model could not continue because: ${reason}\n\n${workflowText}\n\nCurrent desktop screenshot:`,
        input.images,
      );
      content.push({
        type: 'image_url',
        image_url: { url: `data:image/png;base64,${latestScreenshotBase64}` },
      });
      messages.push({ role: 'user', content });
      input.callbacks.onProgress(
        'Continuing with the configured cloud model after your approval.',
        `data:image/png;base64,${latestScreenshotBase64}`,
      );
    };

    const referenceImages: WorkflowVisionImage[] = [];
    if (activeMode === 'local') {
      try {
        for (const [index, image] of input.images.slice(0, 3).entries()) {
          if (!isSupportedImageMimeType(image.mimeType)) {
            throw new Error(`Reference image ${index + 1} has an unsupported format.`);
          }
          const frame = await normalizeDesktopImage(
            { data: image.base64, mimeType: image.mimeType },
            { headers, signal: input.callbacks.signal },
          );
          referenceImages.push({ label: `Reference image ${index + 1}`, frame });
        }
      } catch (error) {
        const reason = error instanceof Error ? error.message : 'A reference image could not be prepared.';
        await requestCloudFallback(reason);
      }
    }

    for (let round = 0; round < 20; round += 1) {
      if (input.callbacks.signal?.aborted) throw new Error('Workflow run stopped.');
      let assistant: AgentMessage | undefined;
      if (activeMode === 'local') {
        if (!latestVisionFrame && !vaultValueWasEntered) {
          await requestCloudFallback('The temporary desktop did not return a local vision frame.');
          continue;
        }
        let rawOutput: string;
        try {
          rawOutput = await input.localGenerator!({
            prompt: buildLocalTurnPrompt(
              workflowText,
              messages,
              desktopWidth,
              desktopHeight,
              vaultValueWasEntered,
            ),
            images: vaultValueWasEntered
              ? []
              : [
                  ...referenceImages,
                  { label: 'Current desktop screenshot', frame: latestVisionFrame! },
                ],
          });
        } catch (error) {
          if (input.callbacks.signal?.aborted) throw new Error('Workflow run stopped.');
          const reason = error instanceof Error ? error.message : 'The on-device vision model failed.';
          await requestCloudFallback(reason);
          continue;
        }

        let localOutput: ReturnType<typeof parseLocalWorkflowOutput>;
        try {
          localOutput = parseLocalWorkflowOutput(rawOutput);
        } catch {
          await requestCloudFallback('The on-device model did not return a supported desktop action.');
          continue;
        }
        if (localOutput.kind === 'cannot_complete') {
          await requestCloudFallback(localOutput.reason);
          continue;
        }
        if (localOutput.kind === 'complete') {
          return localOutput.summary || 'Workflow completed.';
        }
        assistant = {
          role: 'assistant',
          tool_calls: [{
            id: createId(),
            type: 'function',
            function: {
              name: localOutput.name,
              arguments: JSON.stringify(localOutput.arguments),
            },
          }],
        };
      } else {
        const response = await fetchCompletion(url, input.apiKey ?? '', {
          model: input.model?.trim() || 'CLOUD_MODEL',
          messages,
          tools: tools.map((definition) => ({ type: 'function', function: definition })),
          tool_choice: 'auto',
        }, input.callbacks.signal);
        assistant = response.choices?.[0]?.message;
        if (!assistant) throw new Error('The cloud endpoint returned no workflow action.');
        if (!assistant.tool_calls?.length) {
          const contentText = typeof assistant.content === 'string' ? assistant.content.trim() : '';
          throw new Error(
            contentText
              ? `The model stopped without verifying completion: ${contentText}`
              : 'The model stopped without verifying the saved success criteria.',
          );
        }
      }
      if (!assistant?.tool_calls?.length) throw new Error('The workflow model returned no desktop action.');
      messages.push(assistant);

      for (const call of assistant.tool_calls) {
        if (input.callbacks.signal?.aborted) throw new Error('Workflow run stopped.');
        let args: Record<string, unknown>;
        try {
          args = JSON.parse(call.function.arguments) as Record<string, unknown>;
        } catch {
          messages.push({ role: 'tool', tool_call_id: call.id, content: 'Invalid JSON tool arguments. Try again with valid arguments.' });
          continue;
        }

        if (call.function.name === 'complete') {
          return boundedString(args.summary, 1_200) || 'Workflow completed.';
        }
        if (call.function.name === 'request_external_confirmation') {
          const reason = boundedString(args.reason, 400) || 'The next action may change data outside the temporary desktop.';
          const approved = await input.callbacks.confirmExternalChange(reason);
          if (!approved) throw new Error('Stopped before the external change, as requested.');
          messages.push({ role: 'tool', tool_call_id: call.id, content: JSON.stringify({ approved: true }) });
          continue;
        }
        if (call.function.name === 'fill_vault_field') {
          if (!input.vaultAccount) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: 'No vault account is linked to this workflow.' });
            continue;
          }
          const field = args.field === 'username' || args.field === 'password' ? args.field : null;
          if (!field) {
            messages.push({ role: 'tool', tool_call_id: call.id, content: 'Choose the username or password field.' });
            continue;
          }
          const approved = await input.callbacks.confirmVaultFill(field, input.vaultAccount);
          if (!approved) throw new Error('Stopped before entering the vault value.');
          const secret = await input.callbacks.getSecret(field);
          const result = await performDesktopAction(
            {
              sessionId: session.sessionId,
              action: 'type_text',
              text: secret,
            },
            { headers, signal: input.callbacks.signal },
          ) as DesktopActionResponse;
          vaultValueWasEntered = true;
          latestScreenshotBase64 = null;
          latestVisionFrame = undefined;
          const localScreenshot = result.screenshot
            ? `data:image/png;base64,${result.screenshot}`
            : undefined;
          input.callbacks.onProgress(
            `Filled the selected account ${field} field. Any screenshot is shown only on this device, not sent to the model.`,
            localScreenshot,
          );
          messages.push({
            role: 'tool',
            tool_call_id: call.id,
            content: JSON.stringify({ ok: true, message: 'Vault value entered directly into the focused field; value and screenshot withheld.' }),
          });
          continue;
        }

        if (++actionCount > 60) throw new Error('This run reached its 60-action safety limit.');
        const actionArgs = activeMode === 'local'
          ? mapVisionCoordinates(args, desktopWidth, desktopHeight)
          : args;
        const actionRequest = makeActionRequest(call.function.name, actionArgs, session.sessionId);
        if (!actionRequest) {
          messages.push({ role: 'tool', tool_call_id: call.id, content: 'Unsupported action or invalid arguments. Use a listed desktop action.' });
          continue;
        }
        const result = await performDesktopAction(
          {
            ...actionRequest,
            capture: !vaultValueWasEntered,
            includeVision: activeMode === 'local' && !vaultValueWasEntered,
          },
          {
            headers,
            signal: input.callbacks.signal,
          },
        ) as DesktopActionResponse;
        desktopWidth = result.width;
        desktopHeight = result.height;
        latestScreenshotBase64 = vaultValueWasEntered ? null : result.screenshot;
        latestVisionFrame = vaultValueWasEntered || !result.visionFrame?.rgbBase64
          ? undefined
          : {
              rgbBase64: result.visionFrame.rgbBase64,
              width: result.visionFrame.width,
              height: result.visionFrame.height,
              format: 'rgb',
            };
        const message = describeAction(call.function.name, actionArgs);
        const image = result.screenshot ? `data:image/png;base64,${result.screenshot}` : undefined;
        input.callbacks.onProgress(message, image);
        messages.push({
          role: 'tool',
          tool_call_id: call.id,
          content: activeMode === 'cloud' && image
            ? [
                { type: 'text', text: JSON.stringify({ ok: true, message, width: result.width, height: result.height }) },
                { type: 'image_url', image_url: { url: image } },
              ]
            : JSON.stringify({ ok: true, message, screenshotWithheld: !image }),
        });
      }
      if (round === 19) throw new Error('The workflow reached its model turn limit and was stopped.');
    }
    throw new Error('The workflow stopped before completing.');
  } finally {
    try {
      await stopDesktopSession({ sessionId: session.sessionId }, { headers });
    } catch {
      // The server destroys sessions automatically after five minutes if a stop request fails.
    }
  }
}

type LocalWorkflowOutput =
  | { kind: 'tool'; name: string; arguments: Record<string, unknown> }
  | { kind: 'complete'; summary: string }
  | { kind: 'cannot_complete'; reason: string };

function parseLocalWorkflowOutput(raw: string): LocalWorkflowOutput {
  const normalized = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = normalized.indexOf('{');
  const end = normalized.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('No JSON object returned.');
  const data: unknown = JSON.parse(normalized.slice(start, end + 1));
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Invalid local model response.');
  }
  const value = data as Record<string, unknown>;
  if (typeof value.cannot_complete === 'string' && value.cannot_complete.trim()) {
    return { kind: 'cannot_complete', reason: value.cannot_complete.trim().slice(0, 400) };
  }
  if (value.complete && typeof value.complete === 'object') {
    const complete = value.complete as Record<string, unknown>;
    return { kind: 'complete', summary: boundedString(complete.summary, 1_200) };
  }
  if (!value.tool_call || typeof value.tool_call !== 'object') {
    throw new Error('No supported action was returned.');
  }
  const toolCall = value.tool_call as Record<string, unknown>;
  const name = typeof toolCall.name === 'string' ? toolCall.name : '';
  const allowed = DESKTOP_TOOLS.some((entry) => entry.name === name) || name === 'fill_vault_field';
  if (!allowed || !toolCall.arguments || typeof toolCall.arguments !== 'object' || Array.isArray(toolCall.arguments)) {
    throw new Error('Unsupported local action.');
  }
  return {
    kind: 'tool',
    name,
    arguments: toolCall.arguments as Record<string, unknown>,
  };
}

function buildLocalTurnPrompt(
  workflowText: string,
  messages: AgentMessage[],
  desktopWidth: number,
  desktopHeight: number,
  vaultValueWasEntered: boolean,
): string {
  const history = messages.slice(2).slice(-20).flatMap((message) => {
    if (message.role === 'assistant' && message.tool_calls?.length) {
      return message.tool_calls.map((call) => `Action: ${call.function.name} ${call.function.arguments}`);
    }
    if (message.role === 'tool') {
      if (typeof message.content === 'string') return [`Result: ${message.content}`];
      return ['Result: Tool returned visual data.'];
    }
    return [];
  });
  const allowedActions = [
    'click, double_click, right_click: {"x": integer, "y": integer}',
    'type_text: {"text": non-secret string}',
    'press: {"key": string}',
    'scroll: {"direction": "up" or "down", "amount": optional integer}',
    'open_url: {"url": public HTTP or HTTPS URL}',
    'wait: {"seconds": optional integer}',
    'request_external_confirmation: {"reason": string}',
    'fill_vault_field: {"field": "username" or "password"}',
    'complete: {"summary": string}',
  ].join('\n');
  const imageGuidance = vaultValueWasEntered
    ? 'No screenshots or reference images are available after vault entry. Do not request cloud handoff.'
    : 'The attached images are reference images followed by the current desktop screenshot. The screenshot is 512x512 and may have white letterboxing.';
  return [
    LOCAL_RUN_SYSTEM_PROMPT,
    workflowText,
    `Desktop resolution: ${desktopWidth} by ${desktopHeight}. ${imageGuidance}`,
    'Allowed action formats:',
    allowedActions,
    'Recent action history:',
    history.length ? history.join('\n') : 'No desktop actions have run yet.',
    'Return exactly one JSON object in the required format.',
  ].join('\n\n');
}

function isSupportedImageMimeType(value: string): value is 'image/jpeg' | 'image/png' | 'image/webp' {
  return value === 'image/jpeg' || value === 'image/png' || value === 'image/webp';
}

function mapVisionCoordinates(
  args: Record<string, unknown>,
  desktopWidth: number,
  desktopHeight: number,
): Record<string, unknown> {
  if (
    typeof args.x !== 'number' ||
    typeof args.y !== 'number' ||
    !Number.isInteger(args.x) ||
    !Number.isInteger(args.y) ||
    desktopWidth <= 0 ||
    desktopHeight <= 0
  ) return args;

  const scale = Math.min(512 / desktopWidth, 512 / desktopHeight);
  const renderedWidth = desktopWidth * scale;
  const renderedHeight = desktopHeight * scale;
  const offsetX = (512 - renderedWidth) / 2;
  const offsetY = (512 - renderedHeight) / 2;
  if (
    args.x < offsetX ||
    args.x > offsetX + renderedWidth ||
    args.y < offsetY ||
    args.y > offsetY + renderedHeight
  ) return { ...args, x: -1, y: -1 };

  return {
    ...args,
    x: Math.round(((args.x - offsetX) / renderedWidth) * desktopWidth),
    y: Math.round(((args.y - offsetY) / renderedHeight) * desktopHeight),
  };
}

function tool(
  name: string,
  description: string,
  properties: Record<string, Record<string, unknown>>,
  required: string[],
) {
  return {
    name,
    description,
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties,
      required,
    },
  };
}

function makeActionRequest(
  name: string,
  args: Record<string, unknown>,
  sessionId: string,
) {
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 3_000
      ? value
      : undefined;
  const text = (value: unknown, max = 5_000) =>
    typeof value === 'string' && value.length <= max ? value : undefined;
  const base = { sessionId, capture: true };
  if (name === 'click' || name === 'double_click' || name === 'right_click') {
    const x = number(args.x);
    const y = number(args.y);
    return x === undefined || y === undefined
      ? null
      : { ...base, action: name, x, y } as const;
  }
  if (name === 'type_text') {
    const value = text(args.text);
    return value === undefined ? null : { ...base, action: 'type_text', text: value } as const;
  }
  if (name === 'press') {
    const key = text(args.key, 120);
    return key === undefined ? null : { ...base, action: 'press', key } as const;
  }
  if (name === 'scroll') {
    const direction = args.direction === 'up' || args.direction === 'down' ? args.direction : null;
    const amount = typeof args.amount === 'number' && Number.isInteger(args.amount) ? Math.max(1, Math.min(10, args.amount)) : 3;
    return direction ? { ...base, action: 'scroll', direction, amount } as const : null;
  }
  if (name === 'open_url') {
    const url = text(args.url, 2_048);
    if (!url || !isHttpUrl(url)) return null;
    return { ...base, action: 'open_url', url } as const;
  }
  if (name === 'wait') {
    const seconds = typeof args.seconds === 'number' && Number.isInteger(args.seconds)
      ? Math.max(1, Math.min(10, args.seconds))
      : 1;
    return { ...base, action: 'wait', amount: seconds } as const;
  }
  return null;
}

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return ['http:', 'https:'].includes(url.protocol) && !url.username && !url.password;
  } catch {
    return false;
  }
}

function describeAction(name: string, args: Record<string, unknown>): string {
  if (name === 'click' || name === 'double_click' || name === 'right_click') {
    return `${name.replace('_', ' ')} at ${String(args.x)}, ${String(args.y)}.`;
  }
  if (name === 'open_url') return 'Opened the requested page.';
  if (name === 'scroll') return `Scrolled ${String(args.direction)}.`;
  if (name === 'wait') return 'Waited for the page to settle.';
  if (name === 'type_text') return 'Typed the requested text.';
  if (name === 'press') return 'Pressed the requested key.';
  return 'Updated the desktop.';
}

function boundedString(value: unknown, maxLength: number): string {
  return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
}
