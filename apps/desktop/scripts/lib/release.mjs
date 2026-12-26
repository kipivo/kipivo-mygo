import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse as parseToml } from "smol-toml";
import agentManifest from "../../../../packages/agent/package.json" with { type: "json" };
import manifest from "../../package.json" with { type: "json" };
import pins from "../release.json" with { type: "json" };

// The locally built helper reports CARGO_PKG_VERSION. Read the literal package
// version without requiring Cargo on machines that only inspect an archive.
const cargo = parseToml(
  readFileSync(new URL("../../../../crates/core/Cargo.toml", import.meta.url), "utf8"),
);

export const appVersion = manifest.version;
export const buildNumber = pins.buildNumber;
export const bunVersion = pins.bun;
if (!/^\d+\.\d+\.\d+$/.test(appVersion) || !Number.isSafeInteger(buildNumber) || buildNumber < 1)
  throw new Error("Invalid desktop version or build number");
if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(bunVersion))
  throw new Error("Invalid release version for bun");

export const helperVersions = Object.freeze({
  "kipivo-agent": agentManifest.version,
  rg: pins.ripgrep,
  "kipivo-core": typeof cargo.package?.version === "string" ? cargo.package.version : undefined,
});
for (const [name, version] of Object.entries(helperVersions)) {
  if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(version))
    throw new Error("Invalid release version for " + name);
}

export const DESKTOP_HELPERS = Object.freeze(Object.keys(helperVersions));
export const helperNotices = Object.freeze({
  "kipivo-agent": "BUN-LICENSE",
  rg: "TOOLS-LICENSE",
});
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

export function helperDownloadInfo(tool, version, triple, bunPlatform) {
  const windows = triple.includes("-windows-");
  if (tool === "bun") {
    const base = `bun-${bunPlatform}`;
    const archive = base + ".zip";
    return {
      base,
      archive,
      url: `https://github.com/oven-sh/bun/releases/download/bun-v${version}/${archive}`,
      windows,
    };
  }
  if (tool === "rg") {
    const base = `ripgrep-${version}-${triple}`;
    const archive = base + (windows ? ".zip" : ".tar.gz");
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
  if (!/^[a-z0-9_-]+$/.test(triple) || !/^(darwin|windows)-(aarch64|x64)$/.test(entry.bunPlatform))
    throw new Error("Invalid download platform for " + triple);
  return releases(triple, entry);
}

// Only the standalone terminal can select the Linux helper catalog.
export function linuxTerminalReleases(triple) {
  const entry = Object.hasOwn(pins.terminalTargets, triple) && pins.terminalTargets[triple];
  if (!entry || !/^linux-(aarch64|x64-baseline)$/.test(entry.bunPlatform))
    throw new Error("No pinned terminal tools for " + triple);
  return releases(triple, entry);
}

function releases(triple, entry) {
  for (const name of ["bun", "rg"]) {
    if (!/^[a-f0-9]{64}$/.test(entry[name]))
      throw new Error("Invalid SHA-256 for " + name + " on " + triple);
  }
  const bun = helperDownloadInfo("bun", bunVersion, triple, entry.bunPlatform);
  const rg = helperDownloadInfo("rg", helperVersions.rg, triple, entry.bunPlatform);
  return {
    bun: {
      archive: bun.archive,
      url: bun.url,
      hash: entry.bun,
      bunPlatform: entry.bunPlatform,
      binary: bun.base + (bun.windows ? "/bun.exe" : "/bun"),
      notice: helperNotices["kipivo-agent"],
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
