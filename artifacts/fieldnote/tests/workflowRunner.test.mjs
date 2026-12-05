import assert from "node:assert/strict";
import { afterEach, test } from "node:test";
import { setBaseUrl } from "@workspace/api-client-react";
import { runWorkflowAgent } from "../src/workflowRunner.ts";

const originalFetch = globalThis.fetch;
const usernameValue = "test-only-username-value";
const passwordValue = "test-only-password-value";
const usernameScreen = "local-only-username-screen";
const passwordScreen = "local-only-password-screen";
const studioConversation = "studio-history-must-not-enter-run";

afterEach(() => {
  globalThis.fetch = originalFetch;
  setBaseUrl(null);
});

test("vault values and post-entry screenshots stay out of every model request", async () => {
  setBaseUrl("https://fieldnote.test");
  const responses = [
    toolCall("fill-username", "fill_vault_field", { field: "username" }),
    toolCall("fill-password", "fill_vault_field", { field: "password" }),
    toolCall("after-vault-click", "click", { x: 80, y: 120 }),
    toolCall("workflow-complete", "complete", { summary: "The schedule is ready." }),
  ];
  const state = installFetch({ responses });
  const callbackOrder = [];
  const progress = [];

  const summary = await runWorkflowAgent(makeInput({
    confirmVaultFill: async (field) => {
      callbackOrder.push(`confirm:${field}`);
      return true;
    },
    getSecret: async (field) => {
      callbackOrder.push(`read:${field}`);
      return field === "username" ? usernameValue : passwordValue;
    },
    onProgress: (...args) => progress.push(args),
  }));

  assert.equal(summary, "The schedule is ready.");
  assert.deepEqual(callbackOrder, [
    "confirm:username",
    "read:username",
    "confirm:password",
    "read:password",
  ]);
  assert.deepEqual(
    state.actionRequests.filter((request) => request.action === "type_text").map((request) => request.text),
    [usernameValue, passwordValue],
  );
  assert.equal(state.actionRequests.at(-1).capture, false);
  assert.equal(state.stopRequests.length, 1);

  const allModelRequests = JSON.stringify(state.modelRequests);
  for (const value of [usernameValue, passwordValue, usernameScreen, passwordScreen, studioConversation]) {
    assert.equal(allModelRequests.includes(value), false, `${value} appeared in a model request`);
  }
  assert.match(JSON.stringify(state.modelRequests[0]), /initial-screen-only/);
  assert.ok(progress.some(([, screenshot]) => screenshot?.includes(usernameScreen)));
  assert.ok(progress.some(([, screenshot]) => screenshot?.includes(passwordScreen)));

  const toolResults = state.modelRequests.flatMap((request) =>
    request.messages.filter((message) => message.role === "tool"),
  );
  const serializedToolResults = JSON.stringify(toolResults);
  for (const value of [usernameValue, passwordValue, usernameScreen, passwordScreen]) {
    assert.equal(serializedToolResults.includes(value), false, `${value} appeared in a model tool result`);
  }
});

test("runs vision workflows on-device without sending a model request to the cloud", async () => {
  setBaseUrl("https://fieldnote.test");
  const state = installFetch();
  const localInputs = [];
  let turn = 0;

  const summary = await runWorkflowAgent({
    ...makeInput(),
    mode: "local",
    localGenerator: async (request) => {
      localInputs.push(request);
      turn += 1;
      return turn === 1
        ? JSON.stringify({ tool_call: { name: "click", arguments: { x: 256, y: 256 } } })
        : JSON.stringify({ complete: { summary: "The schedule is ready." } });
    },
  });

  assert.equal(summary, "The schedule is ready.");
  assert.equal(state.startRequests[0].includeVision, true);
  assert.equal(state.actionRequests.length, 1);
  assert.deepEqual(
    { x: state.actionRequests[0].x, y: state.actionRequests[0].y },
    { x: 640, y: 400 },
  );
  assert.equal(localInputs.length, 2);
  assert.equal(localInputs[0].images[0].frame.width, 512);
  assert.equal(localInputs[0].images[0].frame.rgbBase64, "local-only-rgb-frame");
  assert.equal(state.modelRequests.length, 0);
  assert.equal(state.stopRequests.length, 1);
});

test("requires explicit approval before handing a failed local vision run to the cloud", async () => {
  setBaseUrl("https://fieldnote.test");
  const state = installFetch({
    responses: [toolCall("cloud-complete", "complete", { summary: "The schedule is ready." })],
  });
  const approvals = [];
  let fallbackCount = 0;

  const summary = await runWorkflowAgent({
    ...makeInput({
      confirmCloudFallback: async (reason) => {
        approvals.push(reason);
        return true;
      },
      onCloudFallback: () => { fallbackCount += 1; },
    }),
    mode: "local",
    localGenerator: async () => { throw new Error("Local model unavailable."); },
  });

  assert.equal(summary, "The schedule is ready.");
  assert.deepEqual(approvals, ["Local model unavailable."]);
  assert.equal(fallbackCount, 1);
  assert.equal(state.modelRequests.length, 1);
  assert.match(JSON.stringify(state.modelRequests[0]), /initial-screen-only/);
  assert.equal(state.stopRequests.length, 1);
});

test("declining a vault-field confirmation reads nothing, types nothing, and stops the session", async () => {
  setBaseUrl("https://fieldnote.test");
  const state = installFetch({
    responses: [toolCall("fill-username", "fill_vault_field", { field: "username" })],
  });
  const events = [];

  await assert.rejects(
    runWorkflowAgent(makeInput({
      confirmVaultFill: async () => {
        events.push("confirm");
        return false;
      },
      getSecret: async () => {
        events.push("read");
        return usernameValue;
      },
    })),
    /Stopped before entering the vault value/,
  );

  assert.deepEqual(events, ["confirm"]);
  assert.equal(state.actionRequests.length, 0);
  assert.equal(state.stopRequests.length, 1);
});

test("declining an external-change confirmation prevents the following desktop action", async () => {
  setBaseUrl("https://fieldnote.test");
  const state = installFetch({
    responses: [
      toolCalls([
        toolCall("external-confirmation", "request_external_confirmation", { reason: "Submit this change?" }),
        toolCall("external-click", "click", { x: 10, y: 10 }),
      ]),
    ],
  });

  await assert.rejects(
    runWorkflowAgent(makeInput({
      confirmExternalChange: async () => false,
    })),
    /Stopped before the external change/,
  );

  assert.equal(state.actionRequests.length, 0);
  assert.equal(state.stopRequests.length, 1);
});

test("a cloud error after session creation still stops the desktop", async () => {
  setBaseUrl("https://fieldnote.test");
  const state = installFetch({
    onModelRequest: () => json({ error: { message: "test endpoint unavailable" } }, 503),
  });

  await assert.rejects(
    runWorkflowAgent(makeInput()),
    /test endpoint unavailable/,
  );

  assert.equal(state.startRequests.length, 1);
  assert.equal(state.stopRequests.length, 1);
});

test("cancellation after session creation still stops the desktop", async () => {
  setBaseUrl("https://fieldnote.test");
  const controller = new AbortController();
  const state = installFetch({
    onModelRequest: () => {
      controller.abort();
      return Promise.reject(new Error("simulated model request cancellation"));
    },
  });

  await assert.rejects(
    runWorkflowAgent(makeInput({ signal: controller.signal })),
    /simulated model request cancellation/,
  );

  assert.equal(controller.signal.aborted, true);
  assert.equal(state.startRequests.length, 1);
  assert.equal(state.stopRequests.length, 1);
});

function makeInput(callbackOverrides = {}) {
  return {
    endpoint: "https://cloud.test",
    apiKey: "test-only-model-key",
    e2bApiKey: "test-only-e2b-key",
    model: "test-model",
    workflow: {
      id: "workflow-test",
      title: "Check the schedule",
      goal: "Verify the saved schedule.",
      platform: "browser",
      successCriteria: "The expected schedule is visible.",
      steps: [{
        id: "step-one",
        title: "Open schedule",
        instruction: "Open the calendar page.",
        expectedResult: "The calendar is visible.",
      }],
      images: [],
      conversation: [{ role: "user", content: studioConversation }],
      repeat: "manual",
      reminderHour: 9,
      reminderWeekday: 1,
      vaultAccountId: "account-test",
      notificationId: null,
      lastRunAt: null,
      lastRunSummary: null,
      updatedAt: "2026-01-01T00:00:00.000Z",
    },
    images: [],
    vaultAccount: {
      id: "account-test",
      label: "Work calendar",
      domain: "calendar.example.com",
      requireBiometrics: false,
    },
    callbacks: {
      getSecret: async () => usernameValue,
      onProgress: () => undefined,
      confirmVaultFill: async () => true,
      confirmExternalChange: async () => true,
      ...callbackOverrides,
    },
  };
}

function installFetch({ responses = [], onModelRequest } = {}) {
  const state = {
    modelRequests: [],
    startRequests: [],
    actionRequests: [],
    stopRequests: [],
  };

  globalThis.fetch = async (input, init = {}) => {
    const url = input instanceof Request ? input.url : String(input);
    const body = init.body ? JSON.parse(String(init.body)) : {};

    if (url.endsWith("/api/desktop/start")) {
      state.startRequests.push(body);
      return json({
        sessionId: "temporary-session-test",
        screenshot: "initial-screen-only",
        width: 1280,
        height: 800,
        ...(body.includeVision ? {
          visionFrame: {
            rgbBase64: "local-only-rgb-frame",
            width: 512,
            height: 512,
            format: "rgb",
          },
        } : {}),
      });
    }
    if (url.endsWith("/api/desktop/action")) {
      state.actionRequests.push(body);
      if (body.action === "type_text" && body.text === usernameValue) {
        return json({ screenshot: usernameScreen, width: 1280, height: 800 });
      }
      if (body.action === "type_text" && body.text === passwordValue) {
        return json({ screenshot: passwordScreen, width: 1280, height: 800 });
      }
      return json({
        screenshot: null,
        width: 1280,
        height: 800,
        ...(body.includeVision ? {
          visionFrame: {
            rgbBase64: "local-only-rgb-frame",
            width: 512,
            height: 512,
            format: "rgb",
          },
        } : {}),
      });
    }
    if (url.endsWith("/api/desktop/stop")) {
      state.stopRequests.push(body);
      return json({ ok: true });
    }
    if (url.includes("/chat/completions")) {
      state.modelRequests.push(body);
      if (onModelRequest) return onModelRequest(body, state, init);
      const response = responses[state.modelRequests.length - 1];
      if (!response) throw new Error("The test supplied no model response.");
      return json(response);
    }
    throw new Error(`Unexpected test request: ${url}`);
  };
  return state;
}

function toolCall(id, name, args) {
  return {
    choices: [{
      message: {
        role: "assistant",
        tool_calls: [{
          id,
          type: "function",
          function: { name, arguments: JSON.stringify(args) },
        }],
      },
    }],
  };
}

function toolCalls(calls) {
  return {
    choices: [{
      message: {
        role: "assistant",
        tool_calls: calls.map(({ choices }) => choices[0].message.tool_calls[0]),
      },
    }],
  };
}

function json(value, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}
