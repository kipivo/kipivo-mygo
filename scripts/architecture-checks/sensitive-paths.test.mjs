import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { test } from "vitest";
import contract from "../../tests/fixtures/sensitive-paths.json" with { type: "json" };

const root = path.resolve(import.meta.dirname, "../..");

function read(relative) {
  return readFileSync(path.join(root, relative), "utf8");
}

test("Rust, Go, and TypeScript enforce the same sensitive-path contract", () => {
  const rustPaths = read("crates/core/src/paths.rs");
  const rustSandbox = read("crates/core/src/sandbox.rs");
  const goTools = read("internal/host/tools.go");
  const tsTools = read("packages/agent/src/tools.ts");

  const tsRegexMatch = tsTools.match(/const blocked =\s*\/(.+?)\/i;/);
  assert.ok(tsRegexMatch, "Missing blocked regex in packages/agent/src/tools.ts");
  const tsBlocked = new RegExp(tsRegexMatch[1], "i");

  for (const name of contract.blockedNames) {
    assert.ok(
      rustPaths.includes(`"${name}"`),
      `crates/core/src/paths.rs is missing blocked name "${name}"`,
    );
    assert.ok(
      goTools.includes(`"${name}"`),
      `internal/host/tools.go is missing blocked name "${name}"`,
    );
    assert.ok(
      tsBlocked.test(name),
      `packages/agent/src/tools.ts blocked regex does not match "${name}"`,
    );
  }

  for (const envFile of contract.blockedEnvExamples) {
    assert.ok(tsBlocked.test(envFile), `TS blocked regex must match ${envFile}`);
  }
  assert.ok(rustPaths.includes('starts_with(".env.")'));
  assert.ok(goTools.includes('".env.*"'));
  assert.ok(rustSandbox.includes("\\\\.env($|\\\\.)"));

  for (const ext of contract.blockedExtensions) {
    assert.ok(rustPaths.includes(`"${ext}"`), `Rust paths.rs missing extension "${ext}"`);
    assert.ok(goTools.includes(`"*.${ext}"`), `Go tools.go missing extension "*.${ext}"`);
    assert.ok(tsBlocked.test(`sample.${ext}`), `TS blocked regex missing extension "${ext}"`);
  }

  for (const dir of contract.sandboxDeniedDirs) {
    const bare = dir.replace(/^\./, "");
    assert.ok(
      rustSandbox.includes(bare),
      `crates/core/src/sandbox.rs Seatbelt deny regex missing "${dir}"`,
    );
  }
});
