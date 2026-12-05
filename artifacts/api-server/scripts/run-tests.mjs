import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const scriptDirectory = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(scriptDirectory, "../../..");

const suites = [
  {
    entryPoint: path.join(workspaceRoot, "artifacts/api-server/tests/desktop.test.mjs"),
    output: path.join(workspaceRoot, "artifacts/api-server/dist/tests/desktop.test.mjs"),
  },
  {
    entryPoint: path.join(workspaceRoot, "artifacts/fieldnote/tests/workflowRunner.test.mjs"),
    output: path.join(workspaceRoot, "artifacts/fieldnote/dist/tests/workflowRunner.test.mjs"),
  },
  {
    entryPoint: path.join(workspaceRoot, "artifacts/fieldnote/tests/workflowDraft.test.mjs"),
    output: path.join(workspaceRoot, "artifacts/fieldnote/dist/tests/workflowDraft.test.mjs"),
  },
];

await Promise.all(
  suites.map(({ entryPoint, output }) =>
    build({
      entryPoints: [entryPoint],
      outfile: output,
      bundle: true,
      platform: "node",
      format: "esm",
      target: "node24",
      external: ["@e2b/desktop", "express", "sharp", "@tanstack/react-query", "react"],
      logLevel: "info",
    }),
  ),
);

const result = spawnSync(
  process.execPath,
  ["--test", ...suites.map(({ output }) => output)],
  { cwd: workspaceRoot, stdio: "inherit" },
);

if (result.error) throw result.error;
if (result.signal) {
  console.error(`Tests were interrupted by ${result.signal}.`);
  process.exitCode = 1;
} else {
  process.exitCode = result.status ?? 1;
}
