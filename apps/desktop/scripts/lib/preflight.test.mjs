import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "vitest";
import { assertHostArtifacts, checkHostArtifacts, REQUIRED_HOST_ARTIFACTS } from "./preflight.mjs";

test("preflight reports missing artifacts and passes once all prepared files exist", async () => {
  const root = await mkdtemp(join(tmpdir(), "kipivo-preflight-"));
  try {
    assert.deepEqual(await checkHostArtifacts(root), [...REQUIRED_HOST_ARTIFACTS]);
    await assert.rejects(() => assertHostArtifacts(root), /bun run --filter desktop prepare:host/);

    for (const relative of REQUIRED_HOST_ARTIFACTS) {
      const target = join(root, relative);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, "ok", {
        mode: relative.startsWith(".cache/runtime/") ? 0o755 : 0o644,
      });
    }

    assert.deepEqual(await checkHostArtifacts(root), []);
    await assertHostArtifacts(root);

    await chmod(join(root, ".cache/runtime/kipivo-core"), 0o644);
    await rm(join(root, ".cache/runtime/rg"));
    await symlink("kipivo-agent", join(root, ".cache/runtime/rg"));
    await rm(join(root, "embed/app/index.html"));
    await mkdir(join(root, "embed/app/index.html"));
    await writeFile(join(root, ".cache/runtime/kipivo-agent"), "");
    assert.deepEqual(await checkHostArtifacts(root), [
      "embed/app/index.html",
      ".cache/runtime/kipivo-agent",
      ".cache/runtime/rg",
      ".cache/runtime/kipivo-core",
    ]);
    await assert.rejects(
      () => assertHostArtifacts(root),
      /invalid.*kipivo-core.*bun run --filter desktop prepare:host/,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
