import { GoPurpose, planGo, runGo } from "./lib/go.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

runGo(
  planGo({
    target: resolveDesktopTarget(),
    purpose: GoPurpose.TEST,
    args: [
      "test",
      "-count=1",
      "-timeout=120s",
      "-v",
      "-run",
      "^Test(InstalledPi|InstalledCodex|ReferenceAccount)$",
      ".",
    ],
    extraEnv: { KIPIVO_TEST_REFERENCE: "../.." },
  }),
);
