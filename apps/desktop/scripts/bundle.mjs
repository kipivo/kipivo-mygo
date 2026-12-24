import { execFileSync } from "node:child_process";
import { copyFile, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { extractAndVerifyBundle, verifyExtractedBundle } from "./lib/bundle-verify.mjs";
import { planRelease, runGo } from "./lib/go.mjs";
import { publishOutputs } from "./lib/publish.mjs";
import { prepareReleaseInputs } from "./lib/release-inputs.mjs";
import { writeReleaseManifest } from "./lib/release-manifest.mjs";
import { readReleaseSite } from "./lib/release-site.mjs";
import {
  APP_BUNDLE_NAME as appName,
  APP_EXECUTABLE_NAME as name,
  DESKTOP_HELPERS,
  appVersion,
  buildNumber,
  releaseFiles,
} from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";
import { writeNotices } from "./notices.mjs";

const target = resolveDesktopTarget();
const webOrigin = readReleaseSite();

const id = "com.kipivo.mygo";
const plist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleInfoDictionaryVersion</key><string>6.0</string>
  <key>CFBundleIdentifier</key><string>%ID%</string>
  <key>CFBundleName</key><string>%NAME%</string>
  <key>CFBundleDisplayName</key><string>%NAME%</string>
  <key>CFBundleExecutable</key><string>%NAME%</string>
  <key>CFBundleIconFile</key><string>icon.icns</string>
  <key>CFBundleVersion</key><string>%BUILD%</string>
  <key>CFBundleShortVersionString</key><string>%VERSION%</string>
  <key>CFBundleDevelopmentRegion</key><string>en</string>
  <key>CFBundleLocalizations</key><array><string>en</string><string>zh_CN</string></array>
  <key>LSMinimumSystemVersion</key><string>14.0</string>
  <key>NSPrincipalClass</key><string>NSApplication</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
`
  .replaceAll("%ID%", id)
  .replaceAll("%NAME%", name)
  .replaceAll("%BUILD%", String(buildNumber))
  .replaceAll("%VERSION%", appVersion);

function run(bin, args) {
  execFileSync(bin, args, { stdio: "inherit" });
}

function sign(file, identifier) {
  run("/usr/bin/codesign", [
    "--force",
    "--sign",
    "-",
    "--timestamp=none",
    "--identifier",
    identifier,
    file,
  ]);
}

await mkdir("dist", { recursive: true });
const stage = await mkdtemp(resolve("dist/.stage-"));
try {
  const inputs = await prepareReleaseInputs(stage, target);
  const app = join(stage, appName);
  const files = releaseFiles(target, stage);
  const root = join(app, "Contents");
  for (const folder of ["MacOS", "Resources", "Helpers"]) {
    await mkdir(join(root, folder), { recursive: true });
  }
  const info = join(root, "Info.plist");
  await writeFile(info, plist);
  run("/usr/bin/plutil", ["-lint", info]);
  runGo(planRelease({ target, webOrigin, output: join(root, "MacOS", name) }), {
    cwd: inputs.host,
  });
  for (const helper of DESKTOP_HELPERS) {
    const file = join(root, "Helpers", helper);
    await copyFile(join(inputs.runtime, helper), file);
    // Strip only the staged Node binary and keep its exports for native addons.
    if (helper === "node") run("/usr/bin/strip", ["-S", "-x", file]);
    sign(file, id + "." + helper);
  }
  await copyFile("resources/icon.icns", join(root, "Resources", "icon.icns"));
  await copyFile(inputs.worker, join(root, "Resources", "agent.mjs"));
  await writeNotices(join(root, "Resources", "licenses"), inputs);
  sign(app, id);
  await verifyExtractedBundle({ appDir: app, target, webOrigin });
  run("/usr/bin/ditto", [
    "-c",
    "-k",
    "--keepParent",
    "--norsrc",
    "--noextattr",
    app,
    files.zipPath,
  ]);
  await writeReleaseManifest(files, app, target);
  await extractAndVerifyBundle({ directory: stage, target, webOrigin });
  const names = [appName, basename(files.zipPath), basename(files.manifestPath)];
  await publishOutputs({ stage, destination: "dist", names });
  console.log("Built " + names.join(", "));
} finally {
  await rm(stage, { recursive: true, force: true });
}
