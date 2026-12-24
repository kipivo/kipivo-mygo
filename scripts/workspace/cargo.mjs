import { execFileSync } from "node:child_process";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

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
