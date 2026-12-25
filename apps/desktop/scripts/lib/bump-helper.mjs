import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import semver from "semver";
import { helperDownloadInfo } from "./release.mjs";

const sha256Pattern = /^[a-f0-9]{64}$/;

export function parseNodeShasums(text, version, targets) {
  const byFile = new Map();
  for (const line of text.split(/\r?\n/)) {
    const match = line.trim().match(/^([a-f0-9]{64})\s+(.+)$/);
    if (match) byFile.set(match[2].trim(), match[1]);
  }
  const hashes = {};
  for (const [triple, entry] of Object.entries(targets)) {
    const { archive } = helperDownloadInfo("node", version, triple, entry.nodePlatform);
    const digest = byFile.get(archive);
    if (!digest) throw new Error(`Missing Node SHA-256 for ${archive}`);
    hashes[triple] = digest;
  }
  return hashes;
}

export function parseRipgrepSha256(text, filename) {
  const match = text.trim().match(/^([a-f0-9]{64})(?:\s|$)/);
  if (!match || !sha256Pattern.test(match[1])) {
    throw new Error(`Invalid ripgrep SHA-256 document for ${filename}`);
  }
  return match[1];
}

function applyHelperHashes(next, { label, versionKey, targetKey, version, hashes }) {
  if (!version) return;
  if (semver.valid(version) !== version || semver.prerelease(version)) {
    throw new Error(`Invalid ${label} version: ${version}`);
  }
  next[versionKey] = version;
  for (const [triple, hash] of Object.entries(hashes ?? {})) {
    if (!sha256Pattern.test(hash)) throw new Error(`Invalid ${label} SHA-256 for ${triple}`);
    next.targets[triple][targetKey] = hash;
  }
}

export function updateReleaseCatalog(
  catalog,
  { nodeVersion, nodeHashes, ripgrepVersion, rgHashes, bumpBuild = false },
) {
  const next = structuredClone(catalog);
  if (bumpBuild) next.buildNumber += 1;
  applyHelperHashes(next, {
    label: "Node",
    versionKey: "node",
    targetKey: "node",
    version: nodeVersion,
    hashes: nodeHashes,
  });
  applyHelperHashes(next, {
    label: "ripgrep",
    versionKey: "ripgrep",
    targetKey: "rg",
    version: ripgrepVersion,
    hashes: rgHashes,
  });
  return next;
}

export function updateMiseNodeVersion(miseText, nodeVersion) {
  if (!/^node\s*=\s*"[^"]+"/m.test(miseText)) {
    throw new Error("Could not locate node pin in mise.toml");
  }
  return miseText.replace(/^node\s*=\s*"[^"]+"/m, `node = "${nodeVersion}"`);
}

async function fetchText(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`Failed to fetch ${url}: HTTP ${response.status}`);
  return response.text();
}

export async function runBumpHelper({
  root,
  nodeVersion,
  ripgrepVersion,
  bumpBuild = false,
  dryRun = false,
  fetcher = fetchText,
}) {
  if (!nodeVersion && !ripgrepVersion && !bumpBuild) {
    throw new Error("Specify at least one of --node, --ripgrep, or --bump-build");
  }
  const releasePath = path.join(root, "apps/desktop/scripts/release.json");
  const misePath = path.join(root, "mise.toml");
  const catalog = JSON.parse(await readFile(releasePath, "utf8"));

  let nodeHashes;
  if (nodeVersion) {
    const shasums = await fetcher(`https://nodejs.org/dist/v${nodeVersion}/SHASUMS256.txt`);
    nodeHashes = parseNodeShasums(shasums, nodeVersion, catalog.targets);
  }

  let rgHashes;
  if (ripgrepVersion) {
    rgHashes = {};
    for (const [triple, entry] of Object.entries(catalog.targets)) {
      const { archive, url } = helperDownloadInfo("rg", ripgrepVersion, triple, entry.nodePlatform);
      rgHashes[triple] = parseRipgrepSha256(await fetcher(`${url}.sha256`), archive);
    }
  }

  const next = updateReleaseCatalog(catalog, {
    nodeVersion,
    nodeHashes,
    ripgrepVersion,
    rgHashes,
    bumpBuild,
  });

  if (!dryRun) {
    await writeFile(releasePath, JSON.stringify(next, null, 2) + "\n");
    if (nodeVersion) {
      const mise = await readFile(misePath, "utf8");
      await writeFile(misePath, updateMiseNodeVersion(mise, nodeVersion));
    }
  }
  return next;
}
