import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { afterEach, test } from "node:test";
import express from "express";
import { Sandbox } from "@e2b/desktop";
import sharp from "sharp";
import desktopRouter from "../src/routes/desktop.ts";

const originalSandboxCreate = Sandbox.create;

afterEach(() => {
  Sandbox.create = originalSandboxCreate;
});

test("normalizes a large reference image into a 512px RGB frame", async (t) => {
  const api = await startApi(t);
  const pixels = randomBytes(512 * 512 * 3);
  const image = await sharp(pixels, {
    raw: { width: 512, height: 512, channels: 3 },
  }).png().toBuffer();
  assert.ok(image.length > 100 * 1024, "fixture should exceed Express's default JSON body limit");

  const response = await api.post("/desktop/normalize-image", {
    data: image.toString("base64"),
    mimeType: "image/png",
  }, "unit-test-image-key");

  assert.equal(response.status, 200);
  const frame = await response.json();
  assert.equal(frame.width, 512);
  assert.equal(frame.height, 512);
  assert.equal(frame.format, "rgb");
  assert.equal(Buffer.from(frame.rgbBase64, "base64").length, 512 * 512 * 3);
});

test("rejects local and credential-bearing URLs before creating a desktop", async (t) => {
  const api = await startApi(t);
  const fixture = makeSandbox();
  const createCalls = [];
  Sandbox.create = async (options) => {
    createCalls.push(options);
    return fixture.sandbox;
  };
  const blockedUrls = [
    "http://127.0.0.1",
    "http://10.1.2.3",
    "http://169.254.169.254/latest/meta-data",
    "http://[::1]",
    "http://printer.local",
    "http://service.internal",
    "http://localhost.example.local",
    "https://user:password@example.com",
    "ftp://example.com",
  ];

  for (const [index, startUrl] of blockedUrls.entries()) {
    const response = await api.post("/desktop/start", {
      application: "browser",
      startUrl,
    }, `url-test-key-${index}`);
    assert.equal(response.status, 400, `Expected ${startUrl} to be rejected`);
  }

  assert.equal(createCalls.length, 0);
});

test("does not return typed values, blocks private navigation, and explicitly destroys stopped sessions", async (t) => {
  const api = await startApi(t);
  const fixture = makeSandbox();
  const key = "unit-test-desktop-key-stop";
  Sandbox.create = async () => fixture.sandbox;

  const started = await api.post("/desktop/start", { application: "browser" }, key);
  assert.equal(started.status, 200);
  const { sessionId } = await started.json();

  const typedValue = "test-only-vault-value";
  const typed = await api.post("/desktop/action", {
    sessionId,
    action: "type_text",
    text: typedValue,
    capture: false,
  }, key);
  const typedResult = await typed.json();
  assert.equal(typed.status, 200);
  assert.equal(typedResult.screenshot, null);
  assert.equal(JSON.stringify(typedResult).includes(typedValue), false);
  assert.deepEqual(fixture.state.typedValues, [typedValue]);
  assert.equal(fixture.state.screenshotCalls, 1);

  const openedBeforePrivateUrl = fixture.state.openedUrls.length;
  const privateNavigation = await api.post("/desktop/action", {
    sessionId,
    action: "open_url",
    url: "http://127.0.0.1",
  }, key);
  assert.equal(privateNavigation.status, 400);
  assert.equal(fixture.state.openedUrls.length, openedBeforePrivateUrl);

  const wrongOwnerStop = await api.post("/desktop/stop", { sessionId }, "another-unit-test-key");
  assert.equal(wrongOwnerStop.status, 404);
  assert.equal(fixture.state.killCalls, 0);

  const stopped = await api.post("/desktop/stop", { sessionId }, key);
  assert.equal(stopped.status, 200);
  assert.deepEqual(await stopped.json(), { ok: true });
  assert.equal(fixture.state.killCalls, 1);

  const stoppedAgain = await api.post("/desktop/stop", { sessionId }, key);
  assert.equal(stoppedAgain.status, 404);
  assert.equal(fixture.state.killCalls, 1);
});

test("destroys a newly created sandbox when its initial screenshot fails", async (t) => {
  const api = await startApi(t);
  const fixture = makeSandbox({ failScreenshotAt: 1 });
  Sandbox.create = async () => fixture.sandbox;

  const response = await api.post("/desktop/start", {
    application: "browser",
  }, "unit-test-desktop-key-start-failure");

  assert.equal(response.status, 502);
  assert.equal(fixture.state.killCalls, 1);
});

test("automatically destroys a session when its five-minute lifetime expires", async (t) => {
  const api = await startApi(t);
  const fixture = makeSandbox();
  Sandbox.create = async () => fixture.sandbox;
  t.mock.timers.enable({ apis: ["setTimeout"] });

  const key = "unit-test-desktop-key-expiry";
  const started = await api.post("/desktop/start", { application: "browser" }, key);
  assert.equal(started.status, 200);
  const { sessionId } = await started.json();

  t.mock.timers.tick(5 * 60_000 + 1);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(fixture.state.killCalls, 1);

  const expiredStop = await api.post("/desktop/stop", { sessionId }, key);
  assert.equal(expiredStop.status, 404);
  assert.equal(fixture.state.killCalls, 1);
});

async function startApi(t) {
  const app = express();
  app.use("/api/desktop/normalize-image", express.json({ limit: "2mb" }));
  app.use(express.json());
  app.use((req, _res, next) => {
    req.log = { warn: () => undefined };
    next();
  });
  app.use("/api", desktopRouter);

  const server = createServer(app);
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  }));

  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}/api`;
  return {
    post: (path, body, apiKey) => fetch(`${baseUrl}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-E2B-API-Key": apiKey,
      },
      body: JSON.stringify(body),
    }),
  };
}

function makeSandbox({ failScreenshotAt = 0 } = {}) {
  const state = {
    killCalls: 0,
    screenshotCalls: 0,
    typedValues: [],
    openedUrls: [],
  };
  return {
    state,
    sandbox: {
      open: async (url) => state.openedUrls.push(url),
      wait: async () => undefined,
      screenshot: async () => {
        state.screenshotCalls += 1;
        if (state.screenshotCalls === failScreenshotAt) throw new Error("test screenshot failure");
        return Buffer.from(`test-screen-${state.screenshotCalls}`);
      },
      getScreenSize: async () => ({ width: 1280, height: 800 }),
      write: async (value) => state.typedValues.push(value),
      leftClick: async () => undefined,
      doubleClick: async () => undefined,
      rightClick: async () => undefined,
      press: async () => undefined,
      scroll: async () => undefined,
      kill: async () => {
        state.killCalls += 1;
      },
    },
  };
}
