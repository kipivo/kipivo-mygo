import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { validArtifact, verifyHelper } from "./artifacts.mjs";
import { testPackagedService } from "./desktop-tests.mjs";
import { assertGoBuildInfo, readGoModVersion } from "./go-build-info.mjs";
import { readGoBuildInfo } from "./go.mjs";
import { verifyArchitecture } from "./mach-o.mjs";
import { checkReleaseArchive, checkReleaseBundle } from "./release-manifest.mjs";
import {
  APP_BUNDLE_NAME,
  APP_EXECUTABLE_NAME,
  DESKTOP_HELPERS,
  appVersion,
  buildNumber,
  helperNotices,
  releaseFiles,
} from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

// Keep this list explicit so new data or helper files require a release review.
export const EXPECTED_BUNDLE_FILES = Object.freeze([
  ...DESKTOP_HELPERS.map((name) => "Helpers/" + name),
  "Info.plist",
  "MacOS/" + APP_EXECUTABLE_NAME,
  "Resources/agent.mjs",
  "Resources/icon.icns",
  ...Object.values(helperNotices).map((name) => "Resources/licenses/" + name + ".txt"),
  "Resources/licenses/THIRD-PARTY.txt",
  "_CodeSignature/CodeResources",
]);

async function requireOnlyDirectory(parent, name) {
  const entries = await readdir(parent, { withFileTypes: true });
  if (entries.length !== 1 || !entries[0].isDirectory() || entries[0].name !== name) {
    throw new Error("Bundle contents mismatch (unexpected entries, expected only " + name + ")");
  }
}

export async function verifyArchiveRoot(root) {
  await requireOnlyDirectory(root, APP_BUNDLE_NAME);
}

const allowedDirectories = new Set(
  EXPECTED_BUNDLE_FILES.flatMap((file) => {
    const paths = [];
    for (let dir = dirname(file); dir !== "."; dir = dirname(dir)) paths.push(dir);
    return paths;
  }),
);

export async function verifyBundleContents(appDir) {
  await requireOnlyDirectory(appDir, "Contents");
  const root = join(appDir, "Contents");
  const expected = new Set(EXPECTED_BUNDLE_FILES);
  const unexpected = [];
  const invalid = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    const file = join(entry.parentPath, entry.name);
    const name = file.slice(root.length + 1);
    if (entry.isDirectory() && allowedDirectories.has(name)) continue;
    if (!entry.isFile() || !expected.delete(name)) {
      unexpected.push(name);
      continue;
    }
    const executable = name.startsWith("Helpers/") || name.startsWith("MacOS/");
    if (!(await validArtifact(file, { executable }))) invalid.push(name);
  }
  const parts = [];
  if (unexpected.length) parts.push("unexpected: " + unexpected.sort().join(", "));
  if (expected.size) parts.push("missing: " + [...expected].sort().join(", "));
  if (invalid.length) parts.push("invalid: " + invalid.sort().join(", "));
  if (parts.length) throw new Error("Bundle contents mismatch (" + parts.join("; ") + ")");
}

export function verifyStrippedGoHost(binary) {
  const defined = execFileSync("/usr/bin/nm", ["-U", binary], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  }).trim();
  if (defined.length > 0) {
    throw new Error("Packaged Go host still contains defined symbol table entries (missing -s)");
  }
  const loadCommands = execFileSync("/usr/bin/otool", ["-l", binary], {
    encoding: "utf8",
    maxBuffer: 8 * 1024 * 1024,
  });
  if (/segname __DWARF\b/.test(loadCommands)) {
    throw new Error("Packaged Go host still contains a __DWARF debug segment (missing -w)");
  }
}

export function verifyNodeSymbols(nodeBinary) {
  const names = (flags) =>
    execFileSync("/usr/bin/nm", [flags, nodeBinary], {
      encoding: "utf8",
      maxBuffer: 32 * 1024 * 1024,
    });
  // Defined symbols should all be global, including the Node-API entry points used by addons.
  const globals = names("-gjU");
  if (!/^_napi_create_string_utf8$/m.test(globals)) throw new Error("Missing Node-API export");
  if (names("-jU") !== globals) throw new Error("Packaged Node still contains local symbols");
}

// Go omits the production linker assignment from the stripped build info.
// Ask the actual host before it opens a window, with no inherited MyGo settings.
export async function verifyProductionMode(bin, webOrigin) {
  const home = await mkdtemp(join(tmpdir(), "kipivo-production-"));
  try {
    const args = ["--verify-production"];
    if (webOrigin !== undefined) args.push(webOrigin);
    const result = spawnSync(resolve(bin), args, {
      cwd: home,
      env: { HOME: home, CFFIXED_USER_HOME: home, PATH: "/usr/bin:/bin" },
      encoding: "utf8",
      timeout: 8000,
      killSignal: "SIGKILL",
    });
    if (result.error) throw result.error;
    const expected = `${APP_EXECUTABLE_NAME} ${appVersion} production`;
    if (result.status !== 0 || result.stdout.trim() !== expected) {
      throw new Error(
        "Desktop host did not confirm the expected production mode and version or login origin",
      );
    }
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}

export async function verifyExtractedBundle({
  appDir,
  expectedBundle,
  webOrigin,
  target = resolveDesktopTarget(),
  goModVersion,
  baseEnv = process.env,
}) {
  const resolvedGoModVersion = goModVersion ?? (await readGoModVersion());
  execFileSync("/usr/bin/codesign", ["--verify", "--strict", "--deep", appDir], {
    stdio: "inherit",
  });
  await verifyBundleContents(appDir);
  console.log("Verified packaged file list");
  if (expectedBundle) {
    await checkReleaseBundle(appDir, target, expectedBundle);
    console.log("Verified release manifest and packaged file checksums");
  }

  const info = JSON.parse(
    execFileSync(
      "/usr/bin/plutil",
      ["-convert", "json", "-o", "-", join(appDir, "Contents", "Info.plist")],
      { encoding: "utf8" },
    ),
  );
  if (
    info.CFBundleShortVersionString !== appVersion ||
    info.CFBundleVersion !== String(buildNumber)
  )
    throw new Error("Unexpected desktop version or build number in Info.plist");

  const bin = join(appDir, "Contents", "MacOS", APP_EXECUTABLE_NAME);
  verifyArchitecture(bin, target);
  for (const helper of DESKTOP_HELPERS) {
    await verifyHelper(join(appDir, "Contents", "Helpers", helper), target);
  }
  console.log("Verified executable architectures and helper versions");
  const buildInfo = readGoBuildInfo(bin, { target, baseEnv });
  assertGoBuildInfo({ buildInfo, goModVersion: resolvedGoModVersion, target });
  verifyStrippedGoHost(bin);
  console.log("Verified packaged Go target, build settings, and stripped binary");

  verifyNodeSymbols(join(appDir, "Contents", "Helpers", "node"));
  console.log("Verified packaged Node symbols");
  await verifyProductionMode(bin, webOrigin);
  console.log("Verified MyGo production mode and desktop version");
}

export async function extractAndVerifyBundle({
  directory,
  webOrigin,
  exercise,
  target = resolveDesktopTarget(),
  goModVersion,
  baseEnv = process.env,
}) {
  const files = releaseFiles(target, directory);
  const expectedBundle = await checkReleaseArchive(files, target);
  const home = await mkdtemp(join(tmpdir(), "kipivo-verify-bundle-"));
  try {
    execFileSync("/usr/bin/ditto", ["-x", "-k", files.zipPath, home], { stdio: "inherit" });
    await verifyArchiveRoot(home);
    const appDir = join(home, APP_BUNDLE_NAME);
    await verifyExtractedBundle({
      appDir,
      expectedBundle,
      webOrigin,
      target,
      goModVersion,
      baseEnv,
    });
    testPackagedService({ appDir, target, baseEnv });
    await exercise?.({ appDir, home });
    return files;
  } finally {
    await rm(home, { recursive: true, force: true });
  }
}
