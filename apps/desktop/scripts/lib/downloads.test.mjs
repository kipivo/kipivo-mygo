import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import nodeTypes from "@types/node/package.json" with { type: "json" };
import { test, vi } from "vitest";
import workspace from "../../../../package.json" with { type: "json" };
import { verifiedArchive } from "./downloads.mjs";
import { bunVersion, toolReleases } from "./release.mjs";

const tools = await readFile(new URL("../../../../mise.toml", import.meta.url), "utf8");
const nodePin = tools.match(/^node = "([^"]+)"/m)[1];
const bunPin = tools.match(/^bun = "([^"]+)"/m)[1];

test("the workspace and Node types follow the pinned Node.js major while Bun matches mise.toml", () => {
  const major = nodePin.split(".")[0];
  assert.equal(workspace.engines.node, `${major}.x`);
  assert.equal(process.versions.node.split(".")[0], major);
  assert.equal(nodeTypes.version.split(".")[0], major);
  assert.equal(bunVersion, bunPin);
});

test("desktop tool archives follow the pinned Bun and ripgrep versions and target architecture", () => {
  const targets = [
    ["aarch64-apple-darwin", "darwin-aarch64", false],
    ["x86_64-apple-darwin", "darwin-x64", false],
    ["aarch64-pc-windows-msvc", "windows-aarch64", true],
    ["x86_64-pc-windows-msvc", "windows-x64", true],
    ["x86_64-pc-windows-gnu", "windows-x64", true],
  ];
  for (const [target, bunPlatform, windows] of targets) {
    const { bun, rg } = toolReleases(target);
    assert.equal(
      bun.url,
      `https://github.com/oven-sh/bun/releases/download/bun-v${bunPin}/bun-${bunPlatform}.zip`,
    );
    assert.match(bun.hash, /^[a-f0-9]{64}$/);
    assert.match(rg.hash, /^[a-f0-9]{64}$/);
    assert.equal(rg.archive.endsWith(".zip"), windows);
    assert.equal(bun.binary.endsWith(".exe"), windows);
    assert.equal(rg.binary.endsWith(".exe"), windows);
    assert.ok(rg.archive.includes(target.replace(/-windows-gnu$/, "-windows-msvc")));
  }
  for (const target of [
    "unlisted-target",
    "aarch64-unknown-linux-gnu",
    "x86_64-unknown-linux-gnu",
    "x86_64-unknown-linux-musl",
  ]) {
    assert.throws(() => toolReleases(target), /No pinned desktop tools/);
  }
});

test("downloaded archives are verified before publication and rechecked offline", async ({
  onTestFinished,
}) => {
  const cache = await mkdtemp(join(tmpdir(), "kipivo-bun-"));
  const staging = await mkdtemp(join(cache, "stage-"));
  onTestFinished(async () => {
    vi.unstubAllGlobals();
    await rm(cache, { recursive: true, force: true });
  });
  const download = vi.fn(async () => new Response("fixture"));
  vi.stubGlobal("fetch", download);
  const release = {
    archive: "fixture.zip",
    hash: createHash("sha256").update("fixture").digest("hex"),
    url: "https://example.test/fixture.zip",
  };
  const file = await verifiedArchive(release, cache, staging);
  assert.equal(await readFile(file, "utf8"), "fixture");
  assert.deepEqual(await readdir(staging), []);
  assert.equal(await verifiedArchive(release, cache, staging), file);
  await writeFile(file, "corrupt");
  await assert.rejects(verifiedArchive(release, cache, staging), /checksum mismatch/);
  assert.equal(download.mock.calls.length, 1);
  await rm(file);
  download.mockResolvedValueOnce(new Response("invalid"));
  await assert.rejects(verifiedArchive(release, cache, staging), /checksum mismatch/);
  await assert.rejects(readFile(file), { code: "ENOENT" });
});

test("rejects incomplete download pins and path components before fetching", () => {
  const triple = "aarch64-apple-darwin";
  const entry = { bunPlatform: "darwin-aarch64", bun: "a".repeat(64), rg: "b".repeat(64) };
  for (const invalid of [{ bun: "a" }, { rg: undefined }, { bunPlatform: "../other" }]) {
    assert.throws(() => toolReleases(triple, { [triple]: { ...entry, ...invalid } }), /Invalid/);
  }
});
