import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { join } from "node:path";
import { publishOutputs } from "../../apps/desktop/scripts/lib/publish.mjs";
import { archiveTerminal, buildTerminal, cli, terminalTarget, testTerminal } from "./build.mjs";

export async function runTerminal(task, args) {
  if (!["dev", "test", "build"].includes(task) || (task !== "dev" && args.length))
    throw new Error("Expected dev [arguments], test or build");
  const target = terminalTarget();
  const release = task === "build";
  const product = release ? target.name : "dev";
  const destination = join(cli, release ? "dist" : ".cache");
  await mkdir(destination, { recursive: true });
  const stage = await mkdtemp(join(destination, ".terminal-"));
  try {
    const exe = await buildTerminal(join(stage, product), target);
    if (task === "test") {
      testTerminal(exe, target);
      return;
    }
    const names = release ? await archiveTerminal(stage, target) : [product];
    await publishOutputs({ stage, destination, names });
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
  if (release) {
    console.log("Verified " + join(destination, target.archive));
    return;
  }
  const exe = join(destination, product, "kipivo" + target.ext);
  const child = spawnSync(exe, ["--profile", "dev", ...args], { stdio: "inherit" });
  if (child.error) throw child.error;
  process.exitCode = child.status ?? 1;
}

if (import.meta.main) await runTerminal(process.argv[2], process.argv.slice(3));
