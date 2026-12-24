import { lstat, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { sha256 } from "./downloads.mjs";
import {
  bundleLayout,
  DESKTOP_HELPERS,
  appVersion,
  buildNumber,
  helperVersions,
  toolReleases,
} from "./release.mjs";

async function describe(file) {
  const stat = await lstat(file);
  if (!stat.isFile() || !stat.size) throw new Error("Invalid release file " + basename(file));
  return { name: basename(file), bytes: stat.size, sha256: await sha256(file) };
}

async function describeBundle(appDir, target) {
  const layout = bundleLayout(target);
  const contents = join(appDir, layout.contents);
  const downloads = toolReleases(target.rustTriple);
  const helpers = {};
  for (const name of DESKTOP_HELPERS) {
    const source = downloads[name];
    helpers[name] = {
      version: helperVersions[name],
      source: source ? { archive: source.archive, sha256: source.hash } : { crate: name },
      ...(await describe(join(contents, "Helpers", layout.helper(name)))),
    };
  }
  return {
    host: await describe(join(contents, layout.host)),
    worker: await describe(join(contents, "Resources", "agent.mjs")),
    helpers,
  };
}

async function releaseHeader(zipPath, target) {
  return {
    schemaVersion: 1,
    version: appVersion,
    buildNumber,
    target: target.rustTriple,
    archive: await describe(zipPath),
  };
}

// Hash the staged binaries after stripping and signing. Store the result beside
// the ZIP so it can cover the archive itself without changing its contents.
export async function writeReleaseManifest({ zipPath, manifestPath }, appDir, target) {
  const record = {
    ...(await releaseHeader(zipPath, target)),
    bundle: await describeBundle(appDir, target),
  };
  await writeFile(manifestPath, JSON.stringify(record, null, 2) + "\n", { flag: "wx" });
}

// Never take paths from the sidecar. Check the archive before extraction and
// compare the extracted bytes with the original staged app before execution.
export async function checkReleaseArchive({ zipPath, manifestPath }, target) {
  const { bundle, ...header } = JSON.parse(await readFile(manifestPath, "utf8"));
  if (!bundle || !isDeepStrictEqual(header, await releaseHeader(zipPath, target))) {
    throw new Error("Release manifest does not match archive, version or target");
  }
  return bundle;
}

export async function checkReleaseBundle(appDir, target, expected) {
  if (!isDeepStrictEqual(expected, await describeBundle(appDir, target))) {
    throw new Error("Release manifest does not match packaged binaries or pinned inputs");
  }
}
