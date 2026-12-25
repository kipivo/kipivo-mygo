import { GoPurpose, planBindings, planGo, runGo } from "./go.mjs";
import { assertHostArtifacts } from "./preflight.mjs";
import { resolveDesktopTarget } from "./target.mjs";

export async function runDevHost(target = resolveDesktopTarget()) {
  await assertHostArtifacts();
  runGo(planGo({ target, purpose: GoPurpose.DEV, args: ["run", "."] }));
}

export function runGenerateBindings(output = "src/bindings.gen.ts") {
  runGo(planBindings({ output }));
}

export function runDesktopIntegrations(target = resolveDesktopTarget()) {
  runGo(
    planGo({
      target,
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
}
