import assert from "node:assert/strict";
import { test } from "vitest";
import { assertHelperVersion } from "./artifacts.mjs";
import { helperVersions } from "./release.mjs";

const { "kipivo-agent": agent, rg, "kipivo-core": core } = helperVersions;

test("helper versions match the pinned first line, including ripgrep's optional revision", () => {
  assertHelperVersion("kipivo-agent", `kipivo-agent ${agent}\n`);
  assertHelperVersion("rg", `ripgrep ${rg} (rev 669cb4c755)\nfeatures:+pcre2\n`);
  assertHelperVersion("kipivo-core", `kipivo-core ${core}`);
  for (const [helper, output] of [
    ["kipivo-agent", `kipivo-agent ${agent}1`],
    ["rg", `ripgrep ${rg}1`],
    ["kipivo-core", `unrelated\nkipivo-core ${core}`],
    ["other", ""],
  ])
    assert.throws(() => assertHelperVersion(helper, output), /Unexpected runtime version/);
});
