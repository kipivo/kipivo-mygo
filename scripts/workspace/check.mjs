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
  runBun("run", "lint");
  runBun("x", "--no-install", "oxfmt", "--check", ".");
  run("node", "scripts/cli.mjs", "check", "arch");
  run("node", "scripts/cli.mjs", "check", "skills");
  run("node", "scripts/cli.mjs", "check", "docs");
  runBun("run", "db:check");
  runBun("run", "typecheck");
  runBun("x", "--no-install", "tsc", "--noEmit");
  runBun("run", "test");
  runBun("run", "build");
  if (all) runBun("run", "--filter", "desktop", "check:desktop");
}

if (import.meta.main) {
  runWorkspaceChecks({ all: process.argv[2] === "all" });
}
