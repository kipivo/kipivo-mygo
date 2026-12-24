import assert from "node:assert/strict";
import { test } from "vitest";
import { assertHelperVersion } from "./artifacts.mjs";

test("helper versions match the pinned first line, including ripgrep's optional revision", () => {
  assertHelperVersion("node", "v24.24.0\n");
  assertHelperVersion("rg", "ripgrep 16.0.0 (rev 669cb4c755)\nfeatures:+pcre2\n");
  assertHelperVersion("kipivo-core", "kipivo-core 0.1.0");
  for (const [helper, output] of [
    ["node", "v24.24.01"],
    ["rg", "ripgrep 16.0.01"],
    ["kipivo-core", "unrelated\nkipivo-core 0.1.0"],
    ["other", ""],
  ])
    assert.throws(() => assertHelperVersion(helper, output), /Unexpected runtime version/);
});
