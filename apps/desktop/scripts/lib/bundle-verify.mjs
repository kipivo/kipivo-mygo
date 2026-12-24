import { execFileSync, spawnSync } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { posix, join, resolve, relative, sep } from "node:path";
import { verifyArchitecture } from "./architecture.mjs";
import { validArtifact, verifyHelper } from "./artifacts.mjs";
import { testPackagedService } from "./desktop-tests.mjs";
import { assertGoBuildInfo, readGoModVersion } from "./go-build-info.mjs";
import { readGoBuildInfo } from "./go.mjs";
import { checkReleaseArchive, checkReleaseBundle } from "./release-manifest.mjs";
import {
  bundleLayout,
  APP_EXECUTABLE_NAME,
  DESKTOP_HELPERS,
  appVersion,
  buildNumber,
  helperNotices,
  releaseFiles,
} from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

// Keep this list explicit so new data or helper files require a release review.
const macLayout = bundleLayout({ platform: "darwin" });
export const EXPECTED_BUNDLE_FILES = Object.freeze(bundleFiles(macLayout));

function bundleFiles(layout) {
  return [
    ...DESKTOP_HELPERS.map((name) => "Helpers/" + layout.helper(name)),
    layout.host,
    "Resources/agent.mjs",
    ...Object.values(helperNotices).map((name) => "Resources/licenses/" + name + ".txt"),
    "Resources/licenses/THIRD-PARTY.txt",
    ...(layout.windows
      ? []
      : ["Info.plist", "Resources/icon.icns", "_CodeSignature/CodeResources"]),
  ];
}

async function requireOnlyDirectory(parent, name) {
  const entries = await readdir(parent, { withFileTypes: true });
  if (entries.length !== 1 || !entries[0].isDirectory() || entries[0].name !== name) {
    throw new Error("Bundle contents mismatch (unexpected entries, expected only " + name + ")");
  }
}

export async function verifyArchiveRoot(root, layout = macLayout) {
  await requireOnlyDirectory(root, layout.directory);
}

export async function verifyBundleContents(appDir, layout = macLayout) {
  if (layout.contents) await requireOnlyDirectory(appDir, layout.contents);
  const root = join(appDir, layout.contents);
  const expected = new Set(bundleFiles(layout));
  const allowedDirectories = new Set();
  for (const name of expected) {
    for (let dir = posix.dirname(name); dir !== "."; dir = posix.dirname(dir))
      allowedDirectories.add(dir);
  }
  const unexpected = [];
  const invalid = [];
  for (const entry of await readdir(root, { withFileTypes: true, recursive: true })) {
    const file = join(entry.parentPath, entry.name);
    const name = relative(root, file).split(sep).join("/");
    if (entry.isDirectory() && allowedDirectories.has(name)) continue;
    if (!entry.isFile() || !expected.delete(name)) {
      unexpected.push(name);
      continue;
    }
    const executable = name.startsWith("Helpers/") || name === layout.host;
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
      env:
        process.platform === "win32"
          ? {
              USERPROFILE: home,
              HOME: home,
              SystemRoot: process.env.SystemRoot,
              TEMP: home,
              TMP: home,
            }
          : { HOME: home, CFFIXED_USER_HOME: home, PATH: "/usr/bin:/bin" },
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
  const layout = bundleLayout(target);
  const root = join(appDir, layout.contents);
  if (!layout.windows)
    execFileSync("/usr/bin/codesign", ["--verify", "--strict", "--deep", appDir], {
      stdio: "inherit",
    });
  await verifyBundleContents(appDir, layout);
  console.log("Verified packaged file list");
  if (expectedBundle) {
    await checkReleaseBundle(appDir, target, expectedBundle);
    console.log("Verified release manifest and packaged file checksums");
  }

  if (!layout.windows) {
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
  }
  const bin = join(root, layout.host);
  verifyArchitecture(bin, target, { gui: true });
  for (const helper of DESKTOP_HELPERS) {
    await verifyHelper(join(root, "Helpers", layout.helper(helper)), target);
  }
  console.log("Verified executable architectures and helper versions");
  const buildInfo = readGoBuildInfo(bin, { target, baseEnv });
  assertGoBuildInfo({ buildInfo, goModVersion: resolvedGoModVersion, target });
  console.log("Verified packaged Go target and build settings");
  if (!layout.windows) {
    verifyStrippedGoHost(bin);

    verifyNodeSymbols(join(appDir, "Contents", "Helpers", "node"));
    console.log("Verified stripped host and packaged Node symbols");
  }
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
    const layout = bundleLayout(target);
    if (layout.windows)
      execFileSync(
        join(process.env.SystemRoot, "System32", "tar.exe"),
        ["-xf", resolve(files.zipPath), "-C", home],
        { stdio: "inherit" },
      );
    else execFileSync("/usr/bin/ditto", ["-x", "-k", files.zipPath, home], { stdio: "inherit" });
    await verifyArchiveRoot(home, layout);
    const appDir = join(home, layout.directory);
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
