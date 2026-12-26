import { chmod, copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { runCargo } from "../../../scripts/workspace/rust.mjs";
import { verifyHelper } from "./lib/artifacts.mjs";
import { bundleLayout } from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

export function coreExecutable(messages) {
  const matches = [];
  for (const line of messages.split("\n")) {
    if (!line.trim()) continue;
    const event = JSON.parse(line);
    if (
      event.reason === "compiler-artifact" &&
      event.target?.name === "kipivo-core" &&
      event.target.kind?.includes("bin") &&
      !event.profile?.test &&
      event.executable
    ) {
      matches.push(event.executable);
    }
  }
  if (matches.length !== 1 || !isAbsolute(matches[0])) {
    throw new Error("Cargo must report exactly one absolute kipivo-core executable path");
  }
  return matches[0];
}

export function compileCore(triple, manifest = "../../Cargo.toml") {
  const messages = runCargo(
    [
      "build",
      "--manifest-path",
      manifest,
      "--locked",
      "--release",
      "-p",
      "kipivo-core",
      "--bin",
      "kipivo-core",
      "--target",
      triple,
      "--message-format=json-render-diagnostics",
    ],
    { capture: true },
  );

  return coreExecutable(messages);
}

export async function buildCore(runtime, target) {
  const executable = compileCore(target.rustTriple);
  await mkdir(runtime, { recursive: true });
  const stage = await mkdtemp(join(runtime, ".core-"));
  try {
    const name = bundleLayout(target).helper("kipivo-core");
    const helper = join(stage, name);
    await copyFile(executable, helper);
    await chmod(helper, 0o755);
    await verifyHelper(helper, target);
    await rename(helper, join(runtime, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) await buildCore(".cache/runtime", resolveDesktopTarget());
