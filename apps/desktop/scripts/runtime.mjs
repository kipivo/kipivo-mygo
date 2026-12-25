import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildAgent } from "./agent.mjs";
import { buildCore } from "./core.mjs";
import { verifyHelper } from "./lib/artifacts.mjs";
import { extractTool } from "./lib/downloads.mjs";
import { publishOutputs } from "./lib/publish.mjs";
import { bundleLayout, helperVersions, toolReleases } from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

// Always assemble the entire toolset outside the live runtime. Only the
// verified download cache is shared with another development or release build.
export async function prepareRuntime(runtime, target) {
  const { rg } = toolReleases(target.rustTriple);
  const cache = ".cache/downloads";
  await mkdir(cache, { recursive: true });
  await mkdir(runtime, { recursive: true });
  const temp = await mkdtemp(".cache/staging-");
  try {
    const { binary, license } = await extractTool(rg, cache, temp);
    const file = join(runtime, bundleLayout(target).helper("rg"));
    await rename(binary, file);
    await chmod(file, 0o755);
    await verifyHelper(file, target);
    await writeFile(
      join(runtime, rg.notice),
      ["ripgrep " + helperVersions.rg, await readFile(license, "utf8")].join("\n\n"),
    );
    await buildCore(runtime, target);
    await buildAgent(runtime, target, { cache });
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function runPrepareRuntime(target = resolveDesktopTarget()) {
  const destination = ".cache";
  await mkdir(destination, { recursive: true });
  const stage = await mkdtemp(join(destination, ".prepare-"));
  try {
    await prepareRuntime(join(stage, "runtime"), target);
    await publishOutputs({ stage, destination, names: ["runtime"] });
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await runPrepareRuntime();
}
