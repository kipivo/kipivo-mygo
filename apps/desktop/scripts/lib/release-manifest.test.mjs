import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import {
  checkReleaseArchive,
  checkReleaseBundle,
  writeReleaseManifest,
} from "./release-manifest.mjs";
import { helperVersions, releaseFiles, toolReleases } from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

const target = resolveDesktopTarget("darwin", "arm64");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "kipivo-release-"));
  t.onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const files = releaseFiles(target, dir);
  const contents = join(dir, "Contents");
  for (const name of ["Helpers", "MacOS", "Resources"])
    await mkdir(join(contents, name), { recursive: true });
  for (const file of [
    "MacOS/Kipivo MyGo",
    "Helpers/kipivo-agent",
    "Helpers/rg",
    "Helpers/kipivo-core",
  ])
    await writeFile(join(contents, file), file);
  await writeFile(files.zipPath, "archive");
  await writeReleaseManifest(files, dir, target);
  return { files, dir, contents };
}

test("release metadata separates upstream hashes from final binaries and contains no build paths", async (t) => {
  const { files, dir } = await fixture(t);
  const text = await readFile(files.manifestPath, "utf8");
  assert(!text.includes(dir));
  const { archive, bundle } = JSON.parse(text);
  assert.equal(archive.bytes, 7);
  assert.equal(archive.sha256, hash("archive"));
  assert.equal(bundle.worker, undefined);
  const downloads = toolReleases(target.rustTriple);
  for (const name of ["kipivo-agent", "rg", "kipivo-core"]) {
    const item = bundle.helpers[name];
    assert.equal(item.version, helperVersions[name]);
    assert.equal(item.sha256, hash("Helpers/" + name));
    if (name === "kipivo-core") assert.deepEqual(item.source, { crate: name });
    else if (name === "kipivo-agent") {
      assert.deepEqual(item.source, {
        package: "@kipivo/agent",
        archive: downloads.bun.archive,
        sha256: downloads.bun.hash,
      });
    } else assert.equal(item.source.sha256, downloads[name].hash);
  }
  const expected = await checkReleaseArchive(files, target);
  await checkReleaseBundle(dir, target, expected);
});

test("rejects the wrong architecture, changed ZIP bytes and a missing sidecar before extraction", async (t) => {
  const { files } = await fixture(t);
  await assert.rejects(checkReleaseArchive(files, resolveDesktopTarget("darwin", "x64")), /target/);
  await writeFile(files.zipPath, "Archive");
  await assert.rejects(checkReleaseArchive(files, target), /archive/);
  await rm(files.manifestPath);
  await assert.rejects(checkReleaseArchive(files, target), { code: "ENOENT" });
});

test("rejects a stale helper pin or a modified signed file", async (t) => {
  const { files, dir, contents } = await fixture(t);
  const expected = await checkReleaseArchive(files, target);
  expected.helpers.rg.source.sha256 = hash("other archive");
  await assert.rejects(checkReleaseBundle(dir, target, expected), /pinned inputs/);
  await writeFile(join(contents, "Helpers/kipivo-core"), "different");
  await assert.rejects(
    checkReleaseBundle(dir, target, await checkReleaseArchive(files, target)),
    /packaged binaries/,
  );
});
