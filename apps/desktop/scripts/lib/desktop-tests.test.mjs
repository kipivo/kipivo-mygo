import assert from "node:assert/strict";
import { test } from "vitest";
import { planDesktopTests } from "./desktop-tests.mjs";
import { GoPurpose } from "./go.mjs";
import { resolveDesktopTarget } from "./target.mjs";

test("planDesktopTests schedules workflow and isolated-browser suites in order with bundle env", () => {
  const target = resolveDesktopTarget("darwin", "arm64");
  const plans = planDesktopTests({
    target,
    extraEnv: { KIPIVO_TEST_BUNDLE: "/tmp/Kipivo MyGo.app" },
    baseEnv: { PATH: "/usr/bin", CGO_ENABLED: "1", GOFLAGS: "-race" },
  });

  assert.equal(plans.length, 2);
  assert.equal(plans[0].purpose, GoPurpose.TEST);
  assert.deepEqual(plans[0].args, [
    "test",
    "-trimpath",
    "-buildvcs=false",
    "-tags=e2e",
    "-count=1",
    "-timeout=100s",
    ".",
    "-run",
    "^TestDesktopWorkflow$",
  ]);
  assert.equal(plans[0].env.KIPIVO_TEST_BUNDLE, "/tmp/Kipivo MyGo.app");
  assert.equal(plans[0].env.CGO_ENABLED, "0");
  assert.equal(plans[0].env.GOFLAGS, "");

  assert.equal(plans[1].purpose, GoPurpose.TEST);
  assert.deepEqual(plans[1].args, [
    "test",
    "-trimpath",
    "-buildvcs=false",
    "-tags=e2e",
    "-count=1",
    "-timeout=70s",
    "kipivo-mygo/internal/host",
    "-run",
    "^TestIsolatedBrowser$",
  ]);
  assert.equal(plans[1].env.KIPIVO_TEST_BUNDLE, "/tmp/Kipivo MyGo.app");
});
