import { GoPurpose, planGo, runGo } from "./lib/go.mjs";
import { assertHostArtifacts } from "./lib/preflight.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

await assertHostArtifacts();
runGo(
  planGo({
    target: resolveDesktopTarget(),
    purpose: GoPurpose.DEV,
    args: ["run", "."],
  }),
);
