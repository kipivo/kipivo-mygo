import assert from "node:assert/strict";
import { test } from "vitest";
import { linuxTerminalReleases, toolReleases } from "../../apps/desktop/scripts/lib/release.mjs";
import { terminalTarget } from "./build.mjs";

test("terminal packages have independent Linux targets and no cgo", () => {
  for (const [arch, triple, bun] of [
    ["arm64", "aarch64-unknown-linux-gnu", "linux-aarch64"],
    ["x64", "x86_64-unknown-linux-gnu", "linux-x64-baseline"],
  ]) {
    const t = terminalTarget("linux", arch);
    assert.equal(t.triple, triple);
    assert.equal(t.go.CGO_ENABLED, "0");
    assert.equal(t.go.GOARCH, arch === "x64" ? "amd64" : "arm64");
    assert.ok(t.archive.endsWith("-linux-" + arch + ".tar.gz"));
    const tools = linuxTerminalReleases(t.triple);
    assert.equal(tools.bun.archive, "bun-" + bun + ".zip");
    assert.ok(tools.rg.archive.endsWith(triple + ".tar.gz"));
    assert.throws(() => toolReleases(t.triple), /No pinned desktop tools/);
  }
  assert.throws(() => terminalTarget("linux", "s390x"), /glibc/);
  assert.throws(() => linuxTerminalReleases("x86_64-unknown-linux-musl"), /terminal tools/);
});

test("terminal archives match the native macOS and Windows helpers", () => {
  for (const [platform, arch, triple, bunPlatform, suffix] of [
    ["darwin", "arm64", "aarch64-apple-darwin", "darwin-aarch64", "darwin-arm64.tar.gz"],
    ["darwin", "x64", "x86_64-apple-darwin", "darwin-x64", "darwin-x64.tar.gz"],
    ["win32", "x64", "x86_64-pc-windows-msvc", "windows-x64", "windows-x64.zip"],
  ]) {
    const target = terminalTarget(platform, arch);
    const windows = platform === "win32";
    assert.equal(target.go.GOOS, windows ? "windows" : "darwin");
    assert.equal(target.go.GOARCH, arch === "x64" ? "amd64" : "arm64");
    assert.equal(target.go.CGO_ENABLED, "0");
    assert.equal(target.ext, windows ? ".exe" : "");
    assert.equal(target.triple, triple);
    assert.ok(target.archive.endsWith("-" + suffix));
    const { bun, rg } = toolReleases(triple);
    assert.equal(bun.bunPlatform, bunPlatform);
    assert.ok(bun.binary.endsWith("/bun" + target.ext));
    assert.ok(rg.binary.endsWith("/rg" + target.ext));
  }
  assert.throws(() => terminalTarget("win32", "arm64"), /Windows x64/);
});
