import assert from "node:assert/strict";
import { renderUsage } from "citty";
import { test } from "vitest";
import { rootCommand } from "./cli.mjs";
import { parseRustCheckArgs } from "./commands/check.mjs";

test("root CLI registers all command groups lazily", async () => {
  const names = Object.keys(rootCommand.subCommands).sort();
  assert.deepEqual(names, [
    "browser",
    "check",
    "ci",
    "clean",
    "db",
    "desktop",
    "doctor",
    "release",
    "start",
    "turbo",
  ]);
  for (const [name, loader] of Object.entries(rootCommand.subCommands)) {
    assert.equal(typeof loader, "function", `${name} must be lazy-loaded`);
    const resolved = await loader();
    assert.equal(resolved.meta.name, name);
  }
});

test("root CLI renders usage with all top-level command groups", async () => {
  const usage = await renderUsage(rootCommand);
  assert.match(usage, /kipivo/);
  for (const name of [
    "check",
    "db",
    "browser",
    "start",
    "turbo",
    "desktop",
    "doctor",
    "ci",
    "clean",
    "release",
  ]) {
    assert(usage.includes(name), `usage output missing ${name}`);
  }
});

test("group commands never define a parent run hook alongside subCommands", async () => {
  for (const name of ["check", "db", "browser", "ci", "desktop", "release"]) {
    const group = await rootCommand.subCommands[name]();
    assert.equal(group.run, undefined, `${name} group must not define a parent run hook`);
    assert(Object.keys(group.subCommands).length > 0, `${name} must expose subCommands`);
  }
});

test("parseRustCheckArgs preserves passthrough flags for both explicit and default tasks", () => {
  assert.deepEqual(parseRustCheckArgs({ task: "all" }, []), { task: "all", extra: [] });
  assert.deepEqual(parseRustCheckArgs({ task: "fmt" }, ["fmt"]), { task: "fmt", extra: [] });
  assert.deepEqual(parseRustCheckArgs({ task: "test" }, ["test", "--", "--nocapture"]), {
    task: "test",
    extra: ["--", "--nocapture"],
  });
  assert.deepEqual(parseRustCheckArgs({ task: "all" }, ["--", "--nocapture"]), {
    task: "all",
    extra: ["--", "--nocapture"],
  });
});
