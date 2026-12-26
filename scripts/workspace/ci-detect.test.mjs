import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, vi } from "vitest";
import { parse as parseYaml } from "yaml";
import { detectDesktopChanges } from "./ci-detect.mjs";

test("local and CI detection use the same command after installing its dependencies", () => {
  const workflow = parseYaml(
    readFileSync(new URL("../../.github/workflows/ci.yml", import.meta.url), "utf8"),
  );
  const steps = workflow.jobs.check.steps;
  assert.equal(workflow.jobs.terminal["runs-on"], "ubuntu-24.04");
  assert.equal(workflow.jobs.terminal.env.CGO_ENABLED, "0");
  assert.ok(
    workflow.jobs.terminal.steps.some((step) => step.run?.includes("bun run cli terminal test")),
  );
  const setup = steps.findIndex((step) => step.uses === "./.github/actions/setup-workspace");
  const changes = steps.findIndex((step) => step.id === "changes");
  assert(setup >= 0 && setup < changes);
  assert.equal(steps[changes].run, 'bun run cli ci detect-desktop --base="$BASE" --github-output');
});

test("unavailable comparison bases retain desktop checks", () => {
  for (const base of ["", "0".repeat(40), "unknown-branch-for-kipivo-test"]) {
    assert.equal(detectDesktopChanges({ base }).desktop, true);
  }
});

test("desktop detection handles path moves, non-ASCII names and explicit revisions", (t) => {
  for (const key of [
    "GIT_DIR",
    "GIT_WORK_TREE",
    "GIT_INDEX_FILE",
    "GIT_COMMON_DIR",
    "GIT_OBJECT_DIRECTORY",
  ]) {
    vi.stubEnv(key, undefined);
  }
  const root = mkdtempSync(path.join(tmpdir(), "kipivo-ci-"));
  t.onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", args, { cwd: root, stdio: "pipe" });
  git("init", "--quiet");
  function commit() {
    git("add", "-A");
    git(
      "-c",
      "user.name=Test",
      "-c",
      "user.email=test@example.invalid",
      "-c",
      "core.hooksPath=disabled",
      "commit",
      "--no-gpg-sign",
      "-qm",
      "fixture",
    );
  }
  const file = (name) => {
    const target = path.join(root, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, "fixture");
  };
  file("README.md");
  commit();
  file("apps/web/routes.ts");
  commit();
  const changed = (head = "HEAD") => detectDesktopChanges({ root, base: head + "^", head }).desktop;
  assert.equal(changed(), false);
  file("apps/desktop/入口.ts");
  commit();
  assert.equal(changed(), true);
  renameSync(path.join(root, "apps/desktop/入口.ts"), path.join(root, "notes.md"));
  commit();
  assert.equal(changed(), true);
  assert.equal(changed("HEAD~2"), false);
  for (const name of [
    "internal/diff/diff.go",
    "crates/core/src/git.rs",
    "packages/agent/src/providers.ts",
    "scripts/cli.mjs",
    "scripts/workspace/check.mjs",
    "go.mod",
    "Cargo.lock",
  ]) {
    file(name);
    commit();
    assert.equal(changed(), true, name);
  }
});
