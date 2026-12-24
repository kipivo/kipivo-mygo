import { join } from "node:path";
import { validArtifact } from "./artifacts.mjs";
import { bundleLayout, DESKTOP_HELPERS } from "./release.mjs";

const executables = new Set(
  DESKTOP_HELPERS.map((name) => ".cache/runtime/" + bundleLayout(process).helper(name)),
);

export const REQUIRED_HOST_ARTIFACTS = Object.freeze([
  "embed/app/index.html",
  ...executables,
  ".cache/worker/agent.mjs",
]);

export async function checkHostArtifacts(rootDir = ".") {
  const invalid = [];
  for (const relative of REQUIRED_HOST_ARTIFACTS) {
    const file = join(rootDir, relative);
    if (!(await validArtifact(file, { executable: executables.has(relative) }))) {
      invalid.push(relative);
    }
  }
  return invalid;
}

export async function assertHostArtifacts(rootDir = ".") {
  const invalid = await checkHostArtifacts(rootDir);
  if (invalid.length > 0) {
    throw new Error(
      `Missing or invalid desktop host artifacts (${invalid.join(", ")}). Run pnpm prepare:host first.`,
    );
  }
}
