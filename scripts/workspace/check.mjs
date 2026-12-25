import { spawnSync } from "node:child_process";

function run(command, ...args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) process.exit(result.status ?? 1);
}

export function runBun(...args) {
  run("bun", ...args);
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
    runBun("run", script);
  }
  if (all) runBun("run", "check:desktop");
}

if (import.meta.main) {
  runWorkspaceChecks({ all: process.argv[2] === "all" });
}
