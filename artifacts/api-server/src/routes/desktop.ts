import { createHash, randomUUID } from "node:crypto";
import { isIP } from "node:net";
import { AuthenticationError, Sandbox } from "@e2b/desktop";
import sharp from "sharp";
import {
  PerformDesktopActionBody,
  NormalizeDesktopImageBody,
  StartDesktopSessionBody,
  StopDesktopSessionBody,
} from "@workspace/api-zod";
import { Router } from "express";

const router = Router();
const SESSION_TTL_MS = 5 * 60_000;
const MAX_ACTIVE_SESSIONS = 8;
const MAX_ACTIONS_PER_SESSION = 60;
const STARTS_PER_MINUTE = 3;
const RATE_WINDOW_MS = 60_000;

interface ActiveSession {
  sandbox: Sandbox;
  apiKeyHash: string;
  actions: number;
  expiresAt: number;
  cleanupTimer: ReturnType<typeof setTimeout>;
}

const sessions = new Map<string, ActiveSession>();
const startWindows = new Map<string, { count: number; resetAt: number }>();

router.post("/desktop/start", async (req, res) => {
  const apiKey = getApiKey(req.header("X-E2B-API-Key"));
  if (!apiKey) return res.status(401).json({ error: "Add a valid E2B API key in Fieldnote Settings." });

  const parsed = StartDesktopSessionBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "The desktop session request is invalid." });
  if (parsed.data.startUrl && !isPublicHttpUrl(parsed.data.startUrl)) {
    return res.status(400).json({ error: "Open a public HTTP or HTTPS website." });
  }

  pruneExpiredSessions();
  if (sessions.size >= MAX_ACTIVE_SESSIONS) {
    return res.status(429).json({ error: "Too many active desktop sessions. Try again shortly." });
  }
  const fingerprint = fingerprintKey(apiKey);
  const retryAfter = reserveStart(fingerprint);
  if (retryAfter > 0) {
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).json({ error: "Too many desktop sessions. Wait a minute and try again." });
  }

  let sandbox: Sandbox | undefined;
  let registeredSessionId: string | null = null;
  try {
    sandbox = await Sandbox.create({
      apiKey,
      allowInternetAccess: true,
      timeoutMs: SESSION_TTL_MS,
      resolution: [1280, 800],
      dpi: 96,
    });
    if (parsed.data.application === "browser") {
      await sandbox.open(parsed.data.startUrl ?? "https://example.com");
      await sandbox.wait(1_000);
    } else if (parsed.data.startUrl) {
      await sandbox.open(parsed.data.startUrl);
    }

    const sessionId = randomUUID();
    const cleanupTimer = setTimeout(() => {
      void destroySession(sessionId);
    }, SESSION_TTL_MS);
    cleanupTimer.unref?.();
    sessions.set(sessionId, {
      sandbox,
      apiKeyHash: fingerprint,
      actions: 0,
      expiresAt: Date.now() + SESSION_TTL_MS,
      cleanupTimer,
    });
    registeredSessionId = sessionId;

    const [image, size] = await Promise.all([sandbox.screenshot(), sandbox.getScreenSize()]);
    const screenshot = Buffer.from(image);
    const response: Record<string, unknown> = {
      sessionId,
      screenshot: screenshot.toString("base64"),
      width: size.width,
      height: size.height,
    };
    if (parsed.data.includeVision) {
      response.visionFrame = await createVisionFrame(screenshot);
    }
    return res.json(response);
  } catch (error) {
    const reason = error instanceof AuthenticationError ? "invalid_e2b_key" : getErrorName(error);
    req.log.warn({ reason }, "Temporary desktop session could not be started");
    if (registeredSessionId) await destroySession(registeredSessionId);
    else if (sandbox) await sandbox.kill().catch(() => undefined);
    if (error instanceof AuthenticationError) {
      return res.status(401).json({ error: "E2B rejected the saved API key." });
    }
    return res.status(502).json({ error: "The temporary desktop could not be started. Check the E2B key and try again." });
  }
});

router.post("/desktop/action", async (req, res) => {
  const apiKey = getApiKey(req.header("X-E2B-API-Key"));
  if (!apiKey) return res.status(401).json({ error: "Add a valid E2B API key in Fieldnote Settings." });
  const parsed = PerformDesktopActionBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "The desktop action request is invalid." });

  const session = findSession(parsed.data.sessionId, fingerprintKey(apiKey));
  if (!session) return res.status(404).json({ error: "The desktop session expired. Start the workflow again." });
  if (session.actions >= MAX_ACTIONS_PER_SESSION) {
    return res.status(429).json({ error: "This run reached its action limit. Start a new run if needed." });
  }
  const validationError = validateAction(parsed.data);
  if (validationError) return res.status(400).json({ error: validationError });

  session.actions += 1;
  try {
    const action = parsed.data;
    switch (action.action) {
      case "click":
        await session.sandbox.leftClick(action.x, action.y);
        break;
      case "double_click":
        await session.sandbox.doubleClick(action.x, action.y);
        break;
      case "right_click":
        await session.sandbox.rightClick(action.x, action.y);
        break;
      case "type_text":
        await session.sandbox.write(action.text ?? "");
        break;
      case "press":
        await session.sandbox.press(action.key!.split("+").map((part) => part.trim().toLowerCase()));
        break;
      case "scroll":
        await session.sandbox.scroll(action.direction ?? "down", action.amount ?? 3);
        break;
      case "open_url":
        await session.sandbox.open(action.url!);
        break;
      case "wait":
        await session.sandbox.wait((action.amount ?? 1) * 1_000);
        break;
      case "screenshot":
        break;
    }
    const size = await session.sandbox.getScreenSize();
    const screenshotBytes = action.capture === false
      ? null
      : Buffer.from(await session.sandbox.screenshot());
    const response: Record<string, unknown> = {
      screenshot: screenshotBytes?.toString("base64") ?? null,
      width: size.width,
      height: size.height,
    };
    if (action.includeVision && screenshotBytes) {
      response.visionFrame = await createVisionFrame(screenshotBytes);
    }
    return res.json(response);
  } catch (error) {
    const reason = error instanceof AuthenticationError ? "invalid_e2b_key" : getErrorName(error);
    req.log.warn({ reason, sessionId: parsed.data.sessionId }, "Temporary desktop action failed");
    if (error instanceof AuthenticationError) {
      return res.status(401).json({ error: "E2B rejected the saved API key." });
    }
    return res.status(502).json({ error: "The desktop action could not be completed." });
  }
});

router.post("/desktop/normalize-image", async (req, res) => {
  const apiKey = getApiKey(req.header("X-E2B-API-Key"));
  if (!apiKey) return res.status(401).json({ error: "Add a valid E2B API key in Fieldnote Settings." });

  const parsed = NormalizeDesktopImageBody.safeParse(req.body);
  if (!parsed.success || !isBase64Image(parsed.data?.data)) {
    return res.status(400).json({ error: "The selected image is invalid or too large." });
  }

  try {
    const bytes = Buffer.from(parsed.data.data, "base64");
    if (bytes.length > 1_200_000) {
      return res.status(400).json({ error: "The selected image is too large." });
    }
    const visionFrame = await createVisionFrame(bytes);
    return res.json(visionFrame);
  } catch (error) {
    const reason = getErrorName(error);
    req.log.warn({ reason }, "Workflow reference image could not be normalized");
    return res.status(400).json({ error: "The selected image could not be decoded." });
  }
});

router.post("/desktop/stop", async (req, res) => {
  const apiKey = getApiKey(req.header("X-E2B-API-Key"));
  if (!apiKey) return res.status(401).json({ error: "Add a valid E2B API key in Fieldnote Settings." });
  const parsed = StopDesktopSessionBody.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "The desktop session request is invalid." });
  const session = findSession(parsed.data.sessionId, fingerprintKey(apiKey));
  if (!session) return res.status(404).json({ error: "The desktop session expired or was already stopped." });
    await destroySession(parsed.data.sessionId);
  return res.json({ ok: true });
});

function getApiKey(value: string | undefined): string {
  const key = value?.trim() ?? "";
  return key.length > 0 && key.length <= 512 && !/[\r\n]/.test(key) ? key : "";
}

function fingerprintKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

function findSession(sessionId: string, apiKeyHash: string): ActiveSession | undefined {
  const session = sessions.get(sessionId);
  if (!session || session.expiresAt <= Date.now() || session.apiKeyHash !== apiKeyHash) return undefined;
  return session;
}

function reserveStart(fingerprint: string): number {
  const now = Date.now();
  if (startWindows.size > 500) {
    for (const [key, window] of startWindows) {
      if (window.resetAt <= now) startWindows.delete(key);
    }
  }
  const current = startWindows.get(fingerprint);
  if (!current || current.resetAt <= now) {
    startWindows.set(fingerprint, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return 0;
  }
  if (current.count >= STARTS_PER_MINUTE) return Math.max(1, Math.ceil((current.resetAt - now) / 1_000));
  current.count += 1;
  return 0;
}

type DesktopActionData = ReturnType<typeof PerformDesktopActionBody.parse>;

function validateAction(action: DesktopActionData): string | null {
  if (["click", "double_click", "right_click"].includes(action.action)) {
    if (action.x === undefined || action.y === undefined) return "Mouse actions need x and y coordinates.";
  }
  if (action.action === "type_text" && typeof action.text !== "string") return "Text input is required.";
  if (action.action === "press") {
    if (!action.key || !isSafeKeySequence(action.key)) return "Use a supported keyboard key or key combination.";
  }
  if (action.action === "open_url" && (!action.url || !isPublicHttpUrl(action.url))) {
    return "Open a public HTTP or HTTPS website.";
  }
  return null;
}

function isSafeKeySequence(value: string): boolean {
  const pieces = value.split("+").map((part) => part.trim().toLowerCase());
  if (!pieces.length || pieces.some((part) => !part)) return false;
  const allowed = new Set([
    "ctrl", "control", "alt", "shift", "meta", "super", "enter", "return", "tab",
    "escape", "esc", "backspace", "delete", "space", "up", "down", "left", "right",
    "home", "end", "pageup", "pagedown",
  ]);
  return pieces.every((part) => allowed.has(part) || /^[a-z0-9]$/.test(part));
}

function isPublicHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    const hostname = url.hostname.toLowerCase().replace(/\.$/, "");
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return false;
    if (
      hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".internal") ||
      hostname === "metadata.google.internal"
    ) return false;
    const normalizedIp = hostname.replace(/^\[|\]$/g, "");
    const ipVersion = isIP(normalizedIp);
    if (ipVersion === 4 && isPrivateIpv4(normalizedIp)) return false;
    if (ipVersion === 6) {
      const normalizedV6 = normalizedIp.toLowerCase();
      const firstHextet = Number.parseInt(normalizedV6.split(":")[0] || "0", 16);
      if (!Number.isFinite(firstHextet) || firstHextet < 0x2000 || firstHextet >= 0x4000) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function isBase64Image(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 1_600_000 &&
    value.length % 4 === 0 &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(value)
  );
}

async function createVisionFrame(image: Buffer) {
  const result = await sharp(image, { limitInputPixels: 10_000_000 })
    .rotate()
    .resize(512, 512, {
      fit: "contain",
      background: { r: 255, g: 255, b: 255, alpha: 1 },
    })
    .flatten({ background: { r: 255, g: 255, b: 255 } })
    .toColourspace("srgb")
    .removeAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });

  if (result.info.width !== 512 || result.info.height !== 512 || result.info.channels !== 3) {
    throw new Error("Unexpected RGB image dimensions.");
  }
  return {
    rgbBase64: result.data.toString("base64"),
    width: 512,
    height: 512,
    format: "rgb" as const,
  };
}

function isPrivateIpv4(value: string): boolean {
  const octets = value.split(".").map(Number);
  return (
    octets[0] === 0 ||
    octets[0] === 10 ||
    octets[0] === 127 ||
    octets[0] >= 224 ||
    (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) ||
    (octets[0] === 169 && octets[1] === 254) ||
    (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) ||
    (octets[0] === 192 && (
      octets[1] === 168 ||
      (octets[1] === 0 && octets[2] === 0) ||
      (octets[1] === 0 && octets[2] === 2) ||
      (octets[1] === 88 && octets[2] === 99)
    )) ||
    (octets[0] === 198 && (
      (octets[1] === 18 || octets[1] === 19) ||
      (octets[1] === 51 && octets[2] === 100)
    )) ||
    (octets[0] === 203 && octets[1] === 0 && octets[2] === 113)
  );
}

function pruneExpiredSessions(): void {
  const now = Date.now();
  for (const [sessionId, session] of sessions) {
    if (session.expiresAt <= now) void destroySession(sessionId);
  }
}

async function destroySession(sessionId: string): Promise<void> {
  const session = sessions.get(sessionId);
  if (!session) return;
  sessions.delete(sessionId);
  clearTimeout(session.cleanupTimer);
  try {
    await session.sandbox.kill();
  } catch {
    // The E2B TTL still ends the session if explicit destruction is unavailable.
  }
}

function getErrorName(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 80) : "unknown";
}

export default router;
