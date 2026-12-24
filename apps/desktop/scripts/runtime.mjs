import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { extractNode, verifiedArchive } from "../../../scripts/workspace/node-runtime.mjs";
import { buildCore } from "./core.mjs";
import { verifyHelper } from "./lib/artifacts.mjs";
import { publishOutputs } from "./lib/publish.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";
import releases from "./tool-releases.json" with { type: "json" };

const { ripgrep } = releases;

// The hashes are from the upstream GitHub release assets. The matching npm tarball
// carries the Apache and bundled axe-core notices omitted from the standalone binary.
export function toolReleases(target) {
  const triple = target.replace(/-pc-windows-(gnu|gnullvm)$/, "-pc-windows-msvc");
  const entry = releases.targets[triple];
  if (!entry?.platform) throw new Error("No pinned desktop tools for " + target);
  const windows = triple.includes("-windows-");
  const folder = "ripgrep-" + ripgrep + "-" + triple;
  const archive = folder + (windows ? ".zip" : ".tar.gz");
  return {
    folder,
    suffix: windows ? ".exe" : "",
    rg: {
      archive,
      url: "https://github.com/BurntSushi/ripgrep/releases/download/" + ripgrep + "/" + archive,
      hash: entry.ripgrep,
    },
  };
}

function extract(archive, files, temp) {
  if (archive.endsWith(".zip") && process.platform === "linux")
    execFileSync("unzip", ["-q", archive, ...files, "-d", temp]);
  else execFileSync("tar", ["-xf", archive, "-C", temp, ...files]);
}

async function unpack(target, directory, temp) {
  const release = toolReleases(target);
  const archive = await verifiedArchive(release.rg, directory, temp);
  const entry = release.folder + "/rg" + release.suffix;
  const license = release.folder + "/LICENSE-MIT";
  extract(archive, [entry, license], temp);
  return {
    rg: join(temp, entry),
    license: await readFile(join(temp, license)),
  };
}

async function writeNotices(temp, license) {
  const notices = join(temp, "notices");
  await writeFile(notices, ["ripgrep " + ripgrep, license].join("\n\n"));
  return notices;
}

// Always assemble the entire toolset outside the live runtime. Only the
// verified download cache is shared with another development or release build.
export async function prepareRuntime(runtime, target) {
  const cache = ".cache/downloads";
  await mkdir(cache, { recursive: true });
  await mkdir(runtime, { recursive: true });
  const temp = await mkdtemp(".cache/staging-");
  try {
    const node = await extractNode(target.rustTriple, cache, temp);
    const tools = await unpack(target.rustTriple, cache, temp);
    const notices = await writeNotices(temp, tools.license);
    for (const [source, name] of [
      [node.binary, "node"],
      [tools.rg, "rg"],
      [node.license, "NODE-LICENSE"],
      [notices, "TOOLS-LICENSE"],
    ]) {
      await rename(source, join(runtime, name));
    }
    for (const name of ["node", "rg"]) {
      const file = join(runtime, name);
      await chmod(file, 0o755);
      await verifyHelper(file, target);
    }
    await buildCore(runtime, target);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const destination = ".cache";
  await mkdir(destination, { recursive: true });
  const stage = await mkdtemp(join(destination, ".prepare-"));
  try {
    await prepareRuntime(join(stage, "runtime"), resolveDesktopTarget());
    await publishOutputs({ stage, destination, names: ["runtime"] });
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}
