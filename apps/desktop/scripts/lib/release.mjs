import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import manifest from "../../package.json" with { type: "json" };
import pins from "../release.json" with { type: "json" };

// The locally built helper reports CARGO_PKG_VERSION. Read the literal package
// version without requiring Cargo on machines that only inspect an archive.
const cargo = parseToml(
  readFileSync(new URL("../../../../crates/core/Cargo.toml", import.meta.url), "utf8"),
);

export const appVersion = manifest.version;
export const buildNumber = pins.buildNumber;
if (!/^\d+\.\d+\.\d+$/.test(appVersion) || !Number.isSafeInteger(buildNumber) || buildNumber < 1)
  throw new Error("Invalid desktop version or build number");

export const helperVersions = Object.freeze({
  node: pins.node,
  rg: pins.ripgrep,
  "kipivo-core": typeof cargo.package?.version === "string" ? cargo.package.version : undefined,
});
for (const [name, version] of Object.entries(helperVersions)) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
    throw new Error("Invalid release version for " + name);
}

export const DESKTOP_HELPERS = Object.freeze(Object.keys(helperVersions));
export const helperNotices = Object.freeze({ node: "NODE-LICENSE", rg: "TOOLS-LICENSE" });
export const APP_EXECUTABLE_NAME = "Kipivo MyGo";
export function bundleLayout(target) {
  const windows = target.platform === "win32";
  return {
    windows,
    directory: APP_EXECUTABLE_NAME + (windows ? "" : ".app"),
    contents: windows ? "" : "Contents",
    host: windows ? APP_EXECUTABLE_NAME + ".exe" : "MacOS/" + APP_EXECUTABLE_NAME,
    helper: (name) => name + (windows ? ".exe" : ""),
  };
}

export function releaseFiles(target, directory = "dist") {
  const prefix = join(directory, `Kipivo-MyGo-${appVersion}-${target.zipTag}`);
  return { zipPath: prefix + ".zip", manifestPath: prefix + ".release.json" };
}

export function helperDownloadInfo(tool, version, triple, nodePlatform) {
  const windows = triple.includes("-windows-");
  const extension = windows ? ".zip" : ".tar.gz";
  if (tool === "node") {
    const base = `node-v${version}-${nodePlatform}`;
    const archive = base + extension;
    return {
      base,
      archive,
      url: `https://nodejs.org/dist/v${version}/${archive}`,
      windows,
    };
  }
  if (tool === "rg") {
    const base = `ripgrep-${version}-${triple}`;
    const archive = base + extension;
    return {
      base,
      archive,
      url: `https://github.com/BurntSushi/ripgrep/releases/download/${version}/${archive}`,
      windows,
    };
  }
  throw new Error("Unknown downloadable helper: " + tool);
}

// Only the download catalog accepts platform aliases. Desktop builds still
// require the host and architecture approved by resolveDesktopTarget.
export function toolReleases(target, targets = pins.targets) {
  const triple = target.replace(/-pc-windows-(gnu|gnullvm)$/, "-pc-windows-msvc");
  const entry = Object.hasOwn(targets, triple) && targets[triple];
  if (!entry) throw new Error("No pinned desktop tools for " + target);
  if (!/^[a-z0-9_-]+$/.test(triple) || !/^(darwin|win)-(arm64|x64)$/.test(entry.nodePlatform))
    throw new Error("Invalid download platform for " + triple);
  for (const name of ["node", "rg"]) {
    if (!/^[a-f0-9]{64}$/.test(entry[name]))
      throw new Error("Invalid SHA-256 for " + name + " on " + triple);
  }
  const node = helperDownloadInfo("node", helperVersions.node, triple, entry.nodePlatform);
  const rg = helperDownloadInfo("rg", helperVersions.rg, triple, entry.nodePlatform);
  return {
    node: {
      archive: node.archive,
      url: node.url,
      hash: entry.node,
      binary: node.base + (node.windows ? "/node.exe" : "/bin/node"),
      license: node.base + "/LICENSE",
      notice: helperNotices.node,
    },
    rg: {
      archive: rg.archive,
      url: rg.url,
      hash: entry.rg,
      binary: rg.base + (rg.windows ? "/rg.exe" : "/rg"),
      license: rg.base + "/LICENSE-MIT",
      notice: helperNotices.rg,
    },
  };
}
