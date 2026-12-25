import { execFileSync } from "node:child_process";
import { chmod, mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyHelper } from "./lib/artifacts.mjs";
import { extractTool } from "./lib/downloads.mjs";
import {
  bunVersion,
  bundleLayout,
  helperNotices,
  helperVersions,
  toolReleases,
} from "./lib/release.mjs";
import { resolveDesktopTarget } from "./lib/target.mjs";

const entry = fileURLToPath(import.meta.resolve("@kipivo/agent/worker"));
const bunLicensePath = new URL("../resources/BUN-LICENSE.txt", import.meta.url);

export async function stageBunCompiler(target, cache, temp) {
  const { bun } = toolReleases(target.rustTriple);
  const { binary } = await extractTool(bun, cache, temp);
  if (process.platform !== "win32") await chmod(binary, 0o755);
  return { binary, bunPlatform: bun.bunPlatform };
}

export function compileAgentExecutable({ compiler, targetExecutable, bunPlatform, outfile }) {
  execFileSync(
    compiler,
    [
      "build",
      entry,
      "--compile",
      "--aot",
      "--trim",
      "--minify",
      "--no-compile-function-source",
      "--no-compile-autoload-dotenv",
      "--no-compile-autoload-bunfig",
      "--disallow-code-generation-from-strings=strict",
      `--compile-executable-path=${targetExecutable}`,
      `--target=bun-${bunPlatform}`,
      `--define=__KIPIVO_AGENT_VERSION__=${JSON.stringify(helperVersions["kipivo-agent"])}`,
      "--outfile",
      outfile,
    ],
    { stdio: "inherit" },
  );
}

export async function buildAgent(
  runtime = ".cache/runtime",
  target = resolveDesktopTarget(),
  { cache = ".cache/downloads", compiler } = {},
) {
  await mkdir(cache, { recursive: true });
  await mkdir(runtime, { recursive: true });
  const stage = await mkdtemp(join(runtime, ".agent-"));
  try {
    const hostTarget = resolveDesktopTarget();
    const hostStage = join(stage, "host");
    await mkdir(hostStage, { recursive: true });
    const hostBun = compiler ?? (await stageBunCompiler(hostTarget, cache, hostStage));
    let targetBun = hostBun;
    if (target.rustTriple !== hostTarget.rustTriple) {
      const targetStage = join(stage, "target");
      await mkdir(targetStage, { recursive: true });
      targetBun = await stageBunCompiler(target, cache, targetStage);
    }

    const name = bundleLayout(target).helper("kipivo-agent");
    const staged = join(stage, name);
    compileAgentExecutable({
      compiler: hostBun.binary,
      targetExecutable: targetBun.binary,
      bunPlatform: targetBun.bunPlatform,
      outfile: staged,
    });
    await chmod(staged, 0o755);
    await verifyHelper(staged, target);
    const notice = join(runtime, helperNotices["kipivo-agent"]);
    await writeFile(
      notice,
      ["Bun " + bunVersion, (await readFile(bunLicensePath, "utf8")).trim()].join("\n\n") + "\n",
    );
    await rename(staged, join(runtime, name));
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

if (import.meta.main) await buildAgent();
