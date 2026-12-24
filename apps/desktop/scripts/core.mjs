import { chmod, copyFile, mkdir, mkdtemp, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { runCargo } from "../../../scripts/workspace/cargo.mjs";
import { verifyHelper } from "./lib/artifacts.mjs";
import { coreExecutable } from "./lib/core-artifact.mjs";
import { bundleLayout } from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

export async function buildCore(runtime, target) {
  const messages = runCargo(
    [
      "build",
      "--manifest-path",
      "../../Cargo.toml",
      "--locked",
      "--release",
      "-p",
      "kipivo-core",
      "--bin",
      "kipivo-core",
      "--target",
      target.rustTriple,
      "--message-format=json-render-diagnostics",
    ],
    { capture: true },
  );

  const executable = coreExecutable(messages);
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
