import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";

const cwd = resolve(import.meta.dirname, "../..");
const rustTasks = new Set(["all", "fmt", "test"]);

export function parseRustCheckArgs(args, rawArgs = []) {
  if (rawArgs.length > 0 && rustTasks.has(rawArgs[0])) {
    return { task: rawArgs[0], extra: rawArgs.slice(1) };
  }
  const task = String(args?.task || "all");
  return { task, extra: rawArgs };
}

// Prefer the same rustup installation for builds, metadata and checks. Keep
// the system PATH as a fallback when Cargo is installed without rustup.
export function runCargo(args, { cwd, capture = false, env = process.env } = {}) {
  const home = env.CARGO_HOME || join(homedir(), ".cargo");
  const path = [join(home, "bin"), env.PATH].filter(Boolean).join(delimiter);
  return execFileSync("cargo", args, {
    cwd,
    env: { ...env, PATH: path },
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    encoding: "utf8",
    maxBuffer: 16 << 20,
  });
}

export function runRustCheck(task = "all", args = []) {
  if (!rustTasks.has(task)) throw new Error("Unknown Rust check: " + task);

  if (task !== "test") runCargo(["fmt", "--check"], { cwd });
  if (task === "all") {
    runCargo(["clippy", "--workspace", "--all-targets", "--locked", "--", "-D", "warnings"], {
      cwd,
    });
  }
  if (task !== "fmt") runCargo(["test", "--workspace", "--locked", ...args], { cwd });
}

if (import.meta.main) {
  const [task = "all", ...args] = process.argv.slice(2);
  runRustCheck(task, args);
}
