import manifest from "../package.json" with { type: "json" };
import { bundleZipPath, extractAndVerifyBundle } from "./lib/bundle-verify.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

const target = resolveDesktopTarget();
await extractAndVerifyBundle({
  zipPath: bundleZipPath(manifest.version, target),
  target,
});
