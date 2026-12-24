import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "vitest";
import { runCargo } from "./cargo.mjs";

test("Cargo prefers the configured toolchain and falls back to PATH without changing the caller", async () => {
  const root = await mkdtemp(join(tmpdir(), "kipivo-cargo-"));
  try {
    const home = join(root, "tool chain");
    const installed = join(home, "bin", "cargo");
    await mkdir(join(home, "bin"), { recursive: true });
    await writeFile(installed, '#!/bin/sh\necho "installed $1 $CARGO_TARGET_DIR"\n', {
      mode: 0o755,
    });
    await writeFile(join(root, "cargo"), '#!/bin/sh\necho "fallback $1"\n', { mode: 0o755 });
    const env = Object.freeze({ CARGO_HOME: home, PATH: root, CARGO_TARGET_DIR: "custom output" });
    assert.equal(
      runCargo(["build"], { env, capture: true }).trim(),
      "installed build custom output",
    );
    await rm(installed);
    assert.equal(runCargo(["metadata"], { env, capture: true }).trim(), "fallback metadata");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
