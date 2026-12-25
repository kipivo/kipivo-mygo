import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildCore } from "./core.mjs";
import { verifyHelper } from "./lib/artifacts.mjs";
import { extractTool } from "./lib/downloads.mjs";
import { publishOutputs } from "./lib/publish.mjs";
import { bundleLayout, helperVersions, toolReleases } from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

// Always assemble the entire toolset outside the live runtime. Only the
// verified download cache is shared with another development or release build.
export async function prepareRuntime(runtime, target) {
  const releases = toolReleases(target.rustTriple);
  const cache = ".cache/downloads";
  await mkdir(cache, { recursive: true });
  await mkdir(runtime, { recursive: true });
  const temp = await mkdtemp(".cache/staging-");
  try {
    for (const [name, release] of Object.entries(releases)) {
      const { binary, license } = await extractTool(release, cache, temp);
      const file = join(runtime, bundleLayout(target).helper(name));
      await rename(binary, file);
      await chmod(file, 0o755);
      await verifyHelper(file, target);
      const notice = join(runtime, release.notice);
      if (name === "rg") {
        await writeFile(
          notice,
          ["ripgrep " + helperVersions.rg, await readFile(license)].join("\n\n"),
        );
      } else {
        await rename(license, notice);
      }
    }
    await buildCore(runtime, target);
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
