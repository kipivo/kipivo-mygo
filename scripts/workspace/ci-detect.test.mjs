import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import { parse as parseYaml } from "yaml";
import { shouldRunDesktopChecks } from "./ci-detect.mjs";

const repoRoot = path.resolve(import.meta.dirname, "../..");

test("detects desktop-relevant file paths across Go, Rust, desktop, and root manifests", () => {
  assert.equal(shouldRunDesktopChecks(["apps/web/src/routes/index.tsx"]), false);
  assert.equal(
    shouldRunDesktopChecks(["apps/api/src/routes/orpc.ts", "docs/desktop/architecture.md"]),
    false,
  );
  assert.equal(shouldRunDesktopChecks(["internal/diff/diff.go"]), true);
  assert.equal(shouldRunDesktopChecks(["crates/core/src/git.rs"]), true);
  assert.equal(shouldRunDesktopChecks(["packages/agent/src/providers.ts"]), true);
  assert.equal(shouldRunDesktopChecks(["apps/desktop/src/main.tsx"]), true);
  assert.equal(shouldRunDesktopChecks(["go.mod"]), true);
  assert.equal(shouldRunDesktopChecks(["scripts/cli.mjs"]), true);
  assert.equal(shouldRunDesktopChecks(["scripts/commands/check.mjs"]), true);
});

test("stays in sync with the desktop change-detection pathspecs in .github/workflows/ci.yml", () => {
  const workflow = parseYaml(readFileSync(path.join(repoRoot, ".github/workflows/ci.yml"), "utf8"));
  const step = workflow.jobs?.check?.steps?.find((item) => item.id === "changes");
  assert(step?.run, "Could not locate desktop change-detection step in ci.yml");
  const match = step.run.match(/git diff --quiet "\$BASE" HEAD -- \\\n([\s\S]+?);\s*then/);
  assert(match, "Could not locate git diff pathspecs in ci.yml changes step");
  const tokens = match[1]
    .replaceAll("\\\n", " ")
    .split(/\s+/)
    .map((token) => token.replace(/^'|'$/g, ""))
    .filter(Boolean);
  assert(tokens.length > 0);
  for (const token of tokens) {
    if (token === "Cargo.*") {
      assert.equal(shouldRunDesktopChecks(["Cargo.toml"]), true);
      assert.equal(shouldRunDesktopChecks(["Cargo.lock"]), true);
    } else if (token === "go.*") {
      assert.equal(shouldRunDesktopChecks(["go.mod"]), true);
      assert.equal(shouldRunDesktopChecks(["go.sum"]), true);
    } else if (token === "pnpm-*.yaml") {
      assert.equal(shouldRunDesktopChecks(["pnpm-lock.yaml"]), true);
      assert.equal(shouldRunDesktopChecks(["pnpm-workspace.yaml"]), true);
    } else {
      const sample = token.endsWith("/") ? `${token}sample.txt` : token;
      assert.equal(
        shouldRunDesktopChecks([sample]),
        true,
        `ci-detect.mjs must match ci.yml watch entry "${token}"`,
      );
    }
  }
});
