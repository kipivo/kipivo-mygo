import { cp, mkdir, readdir, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";
import { build } from "vite";
import { prepareRuntime } from "../runtime.mjs";

// Windows runners do not require symlink privileges to stage a release.
const stageSource =
  process.platform === "win32" ? (from, to) => cp(from, to, { recursive: true }) : symlink;

// Go embeds files relative to the package that declares go:embed. Give the
// release its own package directory with the same module path and Go sources,
// so a concurrent development build cannot change the embedded WebView.
export async function stageHost(moduleRoot, desktop = resolve(".")) {
  const host = join(moduleRoot, "apps", "desktop");
  await mkdir(host, { recursive: true });
  for (const name of ["go.mod", "go.sum", "internal"]) {
    await stageSource(resolve(desktop, "../..", name), join(moduleRoot, name));
  }
  for (const entry of await readdir(desktop, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".go") && !entry.name.endsWith("_test.go")) {
      await stageSource(join(desktop, entry.name), join(host, entry.name));
    }
  }
  return host;
}

export async function prepareReleaseInputs(stage, target) {
  const host = await stageHost(join(stage, "module"));
  const runtime = join(stage, "runtime");
  const workerDir = join(stage, "worker");
  await prepareRuntime(runtime, target);
  await build({ configFile: "scripts/agent.config.ts", build: { outDir: workerDir } });
  await build({ configFile: "scripts/web.config.ts", build: { outDir: join(host, "embed/app") } });
  return { host, runtime, worker: join(workerDir, "agent.mjs") };
}
