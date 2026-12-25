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
  APP_EXECUTABLE_NAME as name,
  DESKTOP_HELPERS,
  appVersion,
  buildNumber,
  bundleLayout,
  releaseFiles,
} from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";
import { writeNotices } from "./notices.mjs";

const bundleId = "com.kipivo.mygo";

const agentEntitlementsPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>com.apple.security.cs.allow-jit</key><true/>
  <key>com.apple.security.cs.allow-unsigned-executable-memory</key><true/>
</dict>
</plist>
`;

function buildInfoPlist() {
  return `<?xml version="1.0" encoding="UTF-8"?>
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
    .replaceAll("%ID%", bundleId)
    .replaceAll("%NAME%", name)
    .replaceAll("%BUILD%", String(buildNumber))
    .replaceAll("%VERSION%", appVersion);
}

function run(bin, args) {
  execFileSync(bin, args, { stdio: "inherit" });
}

function sign(file, identifier, entitlements) {
  run("/usr/bin/codesign", [
    "--force",
    "--sign",
    "-",
    "--timestamp=none",
    "--identifier",
    identifier,
    ...(entitlements ? ["--entitlements", entitlements] : []),
    file,
  ]);
}

export async function runDesktopBundle() {
  const target = resolveDesktopTarget();
  const layout = bundleLayout(target);
  const appName = layout.directory;
  const webOrigin = readReleaseSite();

  await mkdir("dist", { recursive: true });
  const stage = await mkdtemp(resolve("dist/.stage-"));
  try {
    const inputs = await prepareReleaseInputs(stage, target);
    const app = join(stage, appName);
    const files = releaseFiles(target, stage);
    const root = join(app, layout.contents);
    for (const folder of ["Resources", "Helpers"]) {
      await mkdir(join(root, folder), { recursive: true });
    }
    let agentEntitlements;
    if (!layout.windows) {
      await mkdir(join(root, "MacOS"));
      const info = join(root, "Info.plist");
      await writeFile(info, buildInfoPlist());
      run("/usr/bin/plutil", ["-lint", info]);
      agentEntitlements = join(stage, "kipivo-agent.entitlements");
      await writeFile(agentEntitlements, agentEntitlementsPlist);
      run("/usr/bin/plutil", ["-lint", agentEntitlements]);
    }
    runGo(planRelease({ target, webOrigin, output: join(root, layout.host) }), {
      cwd: inputs.host,
    });
    for (const helper of DESKTOP_HELPERS) {
      const filename = layout.helper(helper);
      const file = join(root, "Helpers", filename);
      await copyFile(join(inputs.runtime, filename), file);
      if (layout.windows) continue;
      // Never strip kipivo-agent: Bun embeds its compiled program segment inside the Mach-O binary.
      sign(
        file,
        bundleId + "." + helper,
        helper === "kipivo-agent" ? agentEntitlements : undefined,
      );
    }
    if (!layout.windows) {
      await copyFile("resources/icon.icns", join(root, "Resources", "icon.icns"));
    }
    await writeNotices(join(root, "Resources", "licenses"), inputs);
    if (!layout.windows) sign(app, bundleId);
    await verifyExtractedBundle({ appDir: app, target, webOrigin });
    if (layout.windows) {
      run(join(process.env.SystemRoot, "System32", "tar.exe"), [
        "-a",
        "-c",
        "-f",
        files.zipPath,
        "-C",
        stage,
        appName,
      ]);
    } else {
      run("/usr/bin/ditto", [
        "-c",
        "-k",
        "--keepParent",
        "--norsrc",
        "--noextattr",
        app,
        files.zipPath,
      ]);
    }
    await writeReleaseManifest(files, app, target);
    await extractAndVerifyBundle({ directory: stage, target, webOrigin });
    const names = [appName, basename(files.zipPath), basename(files.manifestPath)];
    await publishOutputs({ stage, destination: "dist", names });
    console.log("Built " + names.join(", "));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  await runDesktopBundle();
}
