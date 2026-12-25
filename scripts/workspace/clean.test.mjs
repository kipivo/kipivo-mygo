import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import { planCleanTargets, runClean } from "./clean.mjs";

test.for([false, true])(
  "clean respects runtime publication in the cache root (deep=%s)",
  async (deep, t) => {
    const root = mkdtempSync(path.join(tmpdir(), "kipivo-publish-"));
    t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
    const cache = path.join(root, "apps/desktop/.cache");
    mkdirSync(path.join(cache, ".publishing"), { recursive: true });
    mkdirSync(path.join(cache, "runtime"), { recursive: true });
    const plan = await runClean({ root, cache: true, deep });
    assert.deepEqual(plan.remove, []);
    assert.deepEqual(
      plan.skipped.map((item) => item.path),
      [deep ? "apps/desktop/.cache" : "apps/desktop/.cache/runtime"],
    );
    assert(existsSync(path.join(cache, "runtime")));
    assert(existsSync(path.join(cache, ".publishing")));
  },
);

test("clean removes targeted caches and preserves active .publishing reservations", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-clean-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));

  mkdirSync(path.join(root, "apps/desktop/dist/.publishing"), { recursive: true });
  mkdirSync(path.join(root, "apps/desktop/.cache/runtime"), { recursive: true });
  mkdirSync(path.join(root, "apps/desktop/.cache/downloads"), { recursive: true });
  mkdirSync(path.join(root, ".turbo"), { recursive: true });
  mkdirSync(path.join(root, "target"), { recursive: true });
  mkdirSync(path.join(root, ".cache/playwright"), { recursive: true });
  writeFileSync(path.join(root, "apps/desktop/.cache/runtime/kipivo-agent"), "x");

  const dry = planCleanTargets(root, { all: true });
  assert.deepEqual(dry.remove.map((item) => item.path).sort(), [
    ".turbo",
    "apps/desktop/.cache/runtime",
  ]);
  assert.equal(dry.skipped.length, 1);
  assert.equal(dry.skipped[0].path, "apps/desktop/dist");

  const deepDry = planCleanTargets(root, { deep: true });
  assert.deepEqual(deepDry.remove.map((item) => item.path).sort(), [
    ".cache",
    ".turbo",
    "apps/desktop/.cache",
    "target",
  ]);

  await runClean({ root, all: true, dryRun: false });
  assert.equal(existsSync(path.join(root, ".turbo")), false);
  assert.equal(existsSync(path.join(root, "apps/desktop/.cache/runtime")), false);
  assert.equal(existsSync(path.join(root, "apps/desktop/.cache/downloads")), true);
  assert.equal(existsSync(path.join(root, "target")), true);
  assert.equal(existsSync(path.join(root, "apps/desktop/dist/.publishing")), true);

  await runClean({ root, deep: true, dryRun: false });
  assert.equal(existsSync(path.join(root, "apps/desktop/.cache")), false);
  assert.equal(existsSync(path.join(root, "target")), false);
  assert.equal(existsSync(path.join(root, ".cache")), false);
  assert.equal(existsSync(path.join(root, "apps/desktop/dist/.publishing")), true);
});
