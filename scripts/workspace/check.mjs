import { spawn } from "node:child_process";
import { once } from "node:events";

const independent = [
  ["bun", "run", "lint"],
  ["bun", "x", "--no-install", "oxfmt", "--check", "."],
  [process.execPath, "scripts/cli.mjs", "check", "arch"],
  [process.execPath, "scripts/cli.mjs", "check", "skills"],
  [process.execPath, "scripts/cli.mjs", "check", "docs"],
  ["bun", "run", "db:check"],
];

const ordered = [
  ["bun", "run", "typecheck"],
  ["bun", "x", "--no-install", "tsc", "--noEmit"],
  ["bun", "run", "test"],
  ["bun", "run", "build"],
];
const desktop = ["bun", "run", "--filter", "desktop", "check:desktop"];

export async function runCheck([command, ...args]) {
  try {
    const child = spawn(command, args, { stdio: "inherit" });
    const [code, signal] = await once(child, "close");
    if (code !== 0) console.error("Check failed:", command, ...args, signal ?? code);
    return code ?? 1;
  } catch (error) {
    console.error("Cannot start check:", command, ...args, error.message);
    return 1;
  }
}

export function runDesktopChecks() {
  return runCheck(desktop);
}

export async function runWorkspaceChecks({ all = false, run = runCheck } = {}) {
  // Wait for every reader. Report the first failure in the original command order.
  const codes = await Promise.all(independent.map((task) => run(task)));
  const failure = codes.find((code) => code !== 0);
  if (failure !== undefined) return failure;

  for (const task of ordered) {
    const code = await run(task);
    if (code !== 0) return code;
  }
  return all ? run(desktop) : 0;
}

if (import.meta.main) {
  process.exitCode = await runWorkspaceChecks({ all: process.argv[2] === "all" });
}
