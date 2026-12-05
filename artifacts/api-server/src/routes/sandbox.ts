import { createHash } from "node:crypto";
import { posix } from "node:path";
import { AuthenticationError, CommandExitError, Sandbox, TimeoutError } from "e2b";
import { ExecuteSandboxTaskBody } from "@workspace/api-zod";
import { Router } from "express";

const router = Router();
const TASK_ROOT = "/tmp/fieldnote-workspace";
const SANDBOX_TIMEOUT_MS = 60_000;
const COMMAND_TIMEOUT_MS = 45_000;
const MAX_OUTPUT_CHARS = 4_000;
const MAX_FILE_CHARS = 4_000;
const MAX_TASKS_PER_MINUTE = 8;
const RATE_WINDOW_MS = 60_000;
const TEXT_EXTENSIONS = new Set([
  ".css",
  ".csv",
  ".diff",
  ".go",
  ".html",
  ".java",
  ".js",
  ".json",
  ".jsx",
  ".log",
  ".md",
  ".py",
  ".rs",
  ".sh",
  ".sql",
  ".toml",
  ".ts",
  ".tsx",
  ".txt",
  ".xml",
  ".yaml",
  ".yml",
]);

const requestWindows = new Map<string, { count: number; resetAt: number }>();

router.post("/sandbox/execute", async (req, res) => {
  const apiKey = req.header("X-E2B-API-Key")?.trim() ?? "";
  if (!apiKey || apiKey.length > 512 || /[\r\n]/.test(apiKey)) {
    return res.status(401).json({ error: "Add a valid E2B API key in Fieldnote Settings." });
  }

  const parsed = ExecuteSandboxTaskBody.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "The sandbox task has invalid input." });
  }

  const requestedFiles = parsed.data.files ?? [];
  if (requestedFiles.some((file) => !isSafeTextPath(file))) {
    return res.status(400).json({
      error: "Returned files must be text files inside the task workspace.",
    });
  }

  const retryAfter = reserveTask(apiKey);
  if (retryAfter > 0) {
    res.setHeader("Retry-After", String(retryAfter));
    return res.status(429).json({ error: "Too many sandbox tasks. Wait a minute and try again." });
  }

  let sandbox: Sandbox | undefined;
  try {
    sandbox = await Sandbox.create({
      apiKey,
      timeoutMs: SANDBOX_TIMEOUT_MS,
      allowInternetAccess: false,
    });

    await sandbox.commands.run(`mkdir -p ${TASK_ROOT}`, { timeoutMs: 5_000 });

    let exitCode: number | null = null;
    let stdout = "";
    let stderr = "";
    try {
      const commandResult = await sandbox.commands.run(parsed.data.command, {
        cwd: TASK_ROOT,
        timeoutMs: COMMAND_TIMEOUT_MS,
      });
      exitCode = commandResult.exitCode;
      stdout = commandResult.stdout;
      stderr = commandResult.stderr;
    } catch (error) {
      if (error instanceof CommandExitError) {
        exitCode = error.exitCode;
        stdout = error.stdout;
        stderr = error.stderr;
      } else if (error instanceof TimeoutError) {
        stderr = `Command exceeded the ${COMMAND_TIMEOUT_MS / 1_000}-second time limit.`;
      } else {
        throw error;
      }
    }

    const files = [];
    for (const relativePath of requestedFiles) {
      try {
        const content = await sandbox.files.read(posix.join(TASK_ROOT, relativePath));
        files.push({
          path: relativePath,
          content: content.slice(0, MAX_FILE_CHARS),
          truncated: content.length > MAX_FILE_CHARS,
        });
      } catch {
        files.push({
          path: relativePath,
          content: "The file was not found or could not be read as text.",
          truncated: false,
        });
      }
    }

    return res.json({
      exitCode,
      stdout: stdout.slice(0, MAX_OUTPUT_CHARS),
      stderr: stderr.slice(0, MAX_OUTPUT_CHARS),
      files,
    });
  } catch (error) {
    const reason =
      error instanceof AuthenticationError
        ? "invalid_e2b_key"
        : error instanceof Error
          ? error.name
          : "unknown";
    req.log.warn({ reason }, "Temporary E2B sandbox request failed");
    if (error instanceof AuthenticationError) {
      return res.status(401).json({ error: "E2B rejected the saved API key." });
    }
    return res.status(502).json({
      error: "The temporary sandbox could not complete this task. Check the E2B key and try again.",
    });
  } finally {
    if (sandbox) {
      try {
        await sandbox.kill();
      } catch {
        req.log.warn({ sandboxId: sandbox.sandboxId }, "Temporary E2B sandbox cleanup failed");
      }
    }
  }
});

function isSafeTextPath(value: string): boolean {
  if (!value || value.length > 240 || posix.isAbsolute(value)) return false;
  if (value.split("/").some((part) => !part || part === "." || part === "..")) return false;
  if (!/^[A-Za-z0-9_./-]+$/.test(value)) return false;
  return TEXT_EXTENSIONS.has(posix.extname(value).toLowerCase());
}

function reserveTask(apiKey: string): number {
  const now = Date.now();
  if (requestWindows.size > 500) {
    for (const [fingerprint, window] of requestWindows) {
      if (window.resetAt <= now) requestWindows.delete(fingerprint);
    }
  }

  const fingerprint = createHash("sha256").update(apiKey).digest("hex");
  const current = requestWindows.get(fingerprint);
  if (!current || current.resetAt <= now) {
    requestWindows.set(fingerprint, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return 0;
  }
  if (current.count >= MAX_TASKS_PER_MINUTE) {
    return Math.max(1, Math.ceil((current.resetAt - now) / 1_000));
  }
  current.count += 1;
  return 0;
}

export default router;