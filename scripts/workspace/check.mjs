import { spawnSync } from "node:child_process";

function run(command, ...args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

export function runPnpm(...args) {
  const cli = process.env.npm_execpath;
  if (cli && /\.[cm]?js$/.test(cli)) run(process.execPath, cli, ...args);
  else run(cli ?? "pnpm", ...args);
}

export function runWorkspaceChecks({ all = false } = {}) {
  for (const script of [
    "lint",
    "format:check",
    "check:arch",
    "check:skills",
    "check:docs",
    "db:check",
    "typecheck",
    "typecheck:tests",
    "test",
    "build",
  ]) {
    runPnpm("run", script);
  }
  if (all) runPnpm("run", "check:desktop");
}

if (import.meta.main) {
  runWorkspaceChecks({ all: process.argv[2] === "all" });
}
