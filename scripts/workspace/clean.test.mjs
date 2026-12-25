import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "vitest";
import { planCleanTargets, runClean } from "./clean.mjs";

test("clean removes targeted caches and preserves active .publishing reservations", async (t) => {
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-clean-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));

  mkdirSync(path.join(root, "apps/desktop/dist/.publishing"), { recursive: true });
  mkdirSync(path.join(root, "apps/desktop/.cache/runtime"), { recursive: true });
  mkdirSync(path.join(root, ".turbo"), { recursive: true });
  writeFileSync(path.join(root, "apps/desktop/.cache/runtime/kipivo-agent"), "x");

  const dry = planCleanTargets(root, { all: true });
  assert.deepEqual(dry.remove.map((item) => item.path).sort(), [
    ".turbo",
    "apps/desktop/.cache/runtime",
  ]);
  assert.equal(dry.skipped.length, 1);
  assert.equal(dry.skipped[0].path, "apps/desktop/dist");

  await runClean({ root, all: true, dryRun: false });
  assert.equal(existsSync(path.join(root, ".turbo")), false);
  assert.equal(existsSync(path.join(root, "apps/desktop/.cache/runtime")), false);
  assert.equal(existsSync(path.join(root, "apps/desktop/dist/.publishing")), true);
});
