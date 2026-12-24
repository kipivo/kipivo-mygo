import { GoPurpose, planGo, runGo } from "./go.mjs";
import { resolveDesktopTarget } from "./target.mjs";

// These Go test binaries exercise the checkout with development or packaged helpers.
export function planDesktopTests({
  target = resolveDesktopTarget(),
  extraEnv = {},
  baseEnv = process.env,
} = {}) {
  return [
    planGo({
      target,
      purpose: GoPurpose.TEST,
      args: [
        "test",
        "-tags=e2e",
        "-count=1",
        "-timeout=100s",
        ".",
        "-run",
        "^TestDesktopWorkflow$",
      ],
      extraEnv,
      baseEnv,
    }),
    planGo({
      target,
      purpose: GoPurpose.TEST,
      args: [
        "test",
        "-tags=e2e",
        "-count=1",
        "-timeout=70s",
        "kipivo-mygo/internal/host",
        "-run",
        "^TestIsolatedBrowser$",
      ],
      extraEnv,
      baseEnv,
    }),
  ];
}

export function testDesktop(options = {}) {
  for (const plan of planDesktopTests(options)) {
    runGo(plan);
  }
}

// The test harness prepares a disposable profile and a loopback model. Only the
// released executable taken from the ZIP runs the background task and its tools.
export function testPackagedService({ appDir, target, baseEnv }) {
  const plan = planGo({
    target,
    baseEnv,
    purpose: GoPurpose.TEST,
    args: [
      "test",
      "-count=1",
      "-timeout=45s",
      "-json",
      "-run",
      "^TestPackagedService$",
      "kipivo-mygo/internal/host",
    ],
    extraEnv: { KIPIVO_TEST_BUNDLE: appDir },
  });
  const output = runGo(plan, { capture: true, failureDetail: packagedFailure });
  const passed = output
    .trim()
    .split("\n")
    .some((line) => {
      const result = JSON.parse(line);
      return result.Test === "TestPackagedService" && result.Action === "pass";
    });
  if (!passed) throw new Error("The packaged service workflow did not run");
  console.log("Verified packaged Git reads and background task with Pi, kipivo-core and ripgrep");
}

// Go writes test failures to stdout. Only surface assertions from the isolated probe.
function packagedFailure(stdout) {
  const lines = [];
  for (const line of stdout.trim().split("\n")) {
    if (!line.startsWith("{")) continue;
    const event = JSON.parse(line);
    if (
      event.Test === "TestPackagedService" &&
      event.Action === "output" &&
      event.Output?.includes("packaged_test.go:")
    )
      lines.push(event.Output.trim());
  }
  return lines.length ? "\n" + lines.join("\n") : "";
}
