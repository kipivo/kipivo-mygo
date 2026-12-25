import assert from "node:assert/strict";
import { test, vi } from "vitest";
import { runCheck, runWorkspaceChecks } from "./check.mjs";

test("the six readers start together and return the first failure in command order", async () => {
  const readers = [];
  const run = (task) => new Promise((resolve) => readers.push({ task, resolve }));
  const result = runWorkspaceChecks({ all: true, run });
  assert.deepEqual(
    readers.map(({ task }) => task.slice(1).join(" ")),
    [
      "run lint",
      "x --no-install oxfmt --check .",
      "scripts/cli.mjs check arch",
      "scripts/cli.mjs check skills",
      "scripts/cli.mjs check docs",
      "run db:check",
    ],
  );
  readers[5].resolve(8);
  for (const reader of readers.slice(1, 5)) reader.resolve(0);
  readers[0].resolve(3);
  assert.equal(await result, 3);
  assert.equal(readers.length, 6);
});

test.each([false, true])("ordered checks wait for every reader (all=%s)", async (all) => {
  const { promise, resolve } = Promise.withResolvers();
  const tasks = [];
  const run = async (task) => {
    tasks.push(task);
    if (task.at(-1) === "skills") await promise;
    return 0;
  };
  const result = runWorkspaceChecks({ all, run });
  await new Promise((next) => setImmediate(next));
  assert.equal(tasks.length, 6);
  resolve();
  assert.equal(await result, 0);
  assert.deepEqual(
    tasks.slice(6).map((task) => task.at(-1)),
    ["typecheck", "--noEmit", "test", "build", ...(all ? ["check:desktop"] : [])],
  );
});

test("failure in a later stage stops the build and native checks", async () => {
  const tasks = [];
  const run = async (task) => {
    tasks.push(task.at(-1));
    return task.at(-1) === "test" ? 42 : 0;
  };
  assert.equal(await runWorkspaceChecks({ all: true, run }), 42);
  assert.deepEqual(tasks.slice(6), ["typecheck", "--noEmit", "test"]);
});

test("child failures include the command and propagate a nonzero status", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  assert.equal(await runCheck([process.execPath, "-e", "process.exit(7)"]), 7);
  assert.equal(await runCheck(["__missing_kipivo_check__"]), 1);
  assert.equal(log.mock.calls[0][1], process.execPath);
  assert.equal(log.mock.calls[1][1], "__missing_kipivo_check__");
});
