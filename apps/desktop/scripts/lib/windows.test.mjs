import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "vitest";
import { verifyArchitecture } from "./architecture.mjs";
import { verifyArchiveRoot, verifyBundleContents } from "./bundle-verify.mjs";
import { planRelease } from "./go.mjs";
import {
  writeReleaseManifest,
  checkReleaseArchive,
  checkReleaseBundle,
} from "./release-manifest.mjs";
import { bundleLayout, releaseFiles } from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

const target = resolveDesktopTarget("win32", "x64");
const layout = bundleLayout(target);

async function work(t) {
  const dir = await mkdtemp(join(tmpdir(), "kipivo-windows-"));
  t.onTestFinished(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

test("Windows packages use a GUI host and one portable directory with native helpers", async (t) => {
  const dir = await work(t);
  const extracted = join(dir, "extracted");
  const app = join(extracted, "Kipivo MyGo");
  const { args, env } = planRelease({ target, output: join(app, layout.host) });
  assert.ok(args.some((flag) => flag.includes("-H=windowsgui")));
  assert.equal(env.GOOS, "windows");
  assert.equal(env.GOARCH, "amd64");
  assert.equal(env.CGO_ENABLED, "0");
  assert.equal(target.rustTriple, "x86_64-pc-windows-msvc");
  for (const name of [
    "Kipivo MyGo.exe",
    "Helpers/node.exe",
    "Helpers/rg.exe",
    "Helpers/kipivo-core.exe",
    "Resources/agent.mjs",
    "Resources/licenses/NODE-LICENSE.txt",
    "Resources/licenses/TOOLS-LICENSE.txt",
    "Resources/licenses/THIRD-PARTY.txt",
  ]) {
    const file = join(app, name);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, name, { mode: 0o755 });
  }
  await verifyArchiveRoot(extracted, layout);
  await verifyBundleContents(app, layout);
  const files = releaseFiles(target, dir);
  assert.match(files.zipPath, /-Windows-x64\.zip$/);
  await writeFile(files.zipPath, "archive");
  await writeReleaseManifest(files, app, target);
  const record = await checkReleaseArchive(files, target);
  assert.equal(record.helpers.node.name, "node.exe");
  await checkReleaseBundle(app, target, record);
  await writeFile(join(app, ".env"), "unexpected");
  await assert.rejects(verifyBundleContents(app, layout), /unexpected/);
});

test("Windows checks reject a truncated, wrong-machine or console-mode desktop host", async (t) => {
  const file = join(await work(t), "host.exe");
  const binary = Buffer.alloc(160);
  binary.write("MZ");
  binary.writeUInt32LE(64, 60);
  binary.write("PE", 64);
  binary.writeUInt16LE(0x8664, 68);
  binary.writeUInt16LE(0x20b, 88);
  binary.writeUInt16LE(2, 156);
  const check = () => verifyArchitecture(file, target, { gui: true });
  await writeFile(file, binary);
  check();
  await writeFile(file, binary.subarray(0, 80));
  assert.throws(check, /Windows x64/);
  binary.writeUInt16LE(3, 156);
  await writeFile(file, binary);
  verifyArchitecture(file, target);
  assert.throws(check, /GUI/);
  binary.writeUInt16LE(0xaa64, 68);
  await writeFile(file, binary);
  assert.throws(() => verifyArchitecture(file, target), /Windows x64/);
});
