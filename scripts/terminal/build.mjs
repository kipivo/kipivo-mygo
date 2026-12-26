import { execFileSync } from "node:child_process";
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { compileAgentExecutable } from "../../apps/desktop/scripts/agent.mjs";
import { compileCore } from "../../apps/desktop/scripts/core.mjs";
import { extractTool, sha256 } from "../../apps/desktop/scripts/lib/downloads.mjs";
import {
  appVersion,
  bunVersion,
  helperVersions,
  linuxTerminalReleases,
} from "../../apps/desktop/scripts/lib/release.mjs";
import { resolveDesktopTarget } from "../../apps/desktop/scripts/lib/target.mjs";
import { writeNotices } from "../../apps/desktop/scripts/notices.mjs";

export const root = resolve(import.meta.dirname, "../..");
export const cli = join(root, "apps/cli");

export function terminalTarget(platform = process.platform, arch = process.arch) {
  const linux = platform === "linux";
  if (linux && arch !== "arm64" && arch !== "x64")
    throw new Error("Linux CLI requires glibc on arm64 or x64");
  const triple = linux
    ? (arch === "x64" ? "x86_64" : "aarch64") + "-unknown-linux-gnu"
    : resolveDesktopTarget(platform, arch).rustTriple;
  const windows = platform === "win32";
  const name = ["kipivo", appVersion, windows ? "windows" : platform, arch].join("-");
  return {
    platform,
    arch,
    triple,
    name,
    ext: windows ? ".exe" : "",
    archive: name + (windows ? ".zip" : ".tar.gz"),
    go: {
      GOOS: windows ? "windows" : platform,
      GOARCH: arch === "x64" ? "amd64" : arch,
      CGO_ENABLED: "0",
      GOFLAGS: "",
      GOENV: "off",
      GOWORK: "off",
      GOAMD64: "v1",
    },
  };
}

function go(target, args, options = {}) {
  const { capture = false, extraEnv = {} } = options;
  return execFileSync("go", args, {
    cwd: root,
    encoding: "utf8",
    env: { ...process.env, ...extraEnv, ...target.go },
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
  });
}

async function linuxHelpers(target, helpers) {
  const { bun, rg } = linuxTerminalReleases(target.triple);
  const cache = join(cli, ".cache/downloads");
  await mkdir(cache, { recursive: true });
  const temp = await mkdtemp(join(cache, ".terminal-"));
  try {
    const compiler = (await extractTool(bun, cache, temp)).binary;
    await chmod(compiler, 0o755);
    compileAgentExecutable({
      compiler,
      targetExecutable: compiler,
      bunPlatform: bun.bunPlatform,
      outfile: join(helpers, "kipivo-agent"),
    });
    const search = await extractTool(rg, cache, temp);
    await copyFile(search.binary, join(helpers, "rg"));
    await copyFile(
      compileCore(target.triple, join(root, "Cargo.toml")),
      join(helpers, "kipivo-core"),
    );
    const terms = await readFile(join(root, "apps/desktop/resources/BUN-LICENSE.txt"), "utf8");
    await writeFile(
      join(helpers, "BUN-LICENSE"),
      "Bun " + bunVersion + "\n\n" + terms.trim() + "\n",
    );
    await writeFile(
      join(helpers, "TOOLS-LICENSE"),
      "ripgrep " + helperVersions.rg + "\n\n" + (await readFile(search.license, "utf8")),
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}

export async function buildTerminal(directory, target) {
  const helpers = join(directory, "Helpers");
  await mkdir(helpers, { recursive: true });
  if (target.platform === "linux") {
    await linuxHelpers(target, helpers);
  } else {
    // Reuse native tools without loading a window or a desktop account.
    execFileSync("bun", ["run", "cli", "desktop", "runtime"], {
      cwd: root,
      stdio: ["ignore", "inherit", "inherit"],
    });
    const runtime = join(root, "apps/desktop/.cache/runtime");
    const files = [
      ...Object.keys(helperVersions).map((name) => name + target.ext),
      "BUN-LICENSE",
      "TOOLS-LICENSE",
    ];
    for (const file of files) await copyFile(join(runtime, file), join(helpers, file));
  }
  for (const [name, version] of Object.entries(helperVersions)) {
    const exe = join(helpers, name + target.ext);
    await chmod(exe, 0o755);
    const first = execFileSync(exe, ["--version"], { encoding: "utf8", timeout: 15000 }).split(
      /\r?\n/,
    )[0];
    const expected = (name === "rg" ? "ripgrep" : name) + " " + version;
    if (first !== expected && !first.startsWith(expected + " "))
      throw new Error("Unexpected helper version for " + name);
  }
  const exe = join(directory, "kipivo" + target.ext);
  go(target, [
    "build",
    "-trimpath",
    "-buildvcs=false",
    "-mod=readonly",
    "-ldflags",
    "-s -w -X main.version=" + appVersion,
    "-o",
    exe,
    "./apps/cli",
  ]);
  const info = go(target, ["version", "-m", exe], { capture: true });
  if (!info.includes("CGO_ENABLED=0") || !info.includes("GOARCH=" + target.go.GOARCH))
    throw new Error("Invalid terminal build settings");
  return exe;
}

export function testTerminal(exe, target) {
  go(
    target,
    [
      "test",
      "-trimpath",
      "-buildvcs=false",
      "-mod=readonly",
      "-count=1",
      "-timeout=180s",
      "./apps/cli",
      "./internal/agent",
      "./internal/diff",
    ],
    { extraEnv: { KIPIVO_TEST_CLI: exe } },
  );
}

export async function archiveTerminal(stage, target) {
  const directory = join(stage, target.name);
  const format =
    "{{if and .Module (not .Module.Main)}}{{.Module.Path}} {{.Module.Version}}|{{.Module.Dir}}{{end}}";
  const terminal = {
    modules: go(target, ["list", "-mod=readonly", "-deps", "-f", format, "./apps/cli"], {
      capture: true,
    }).trim(),
    root: go(target, ["env", "GOROOT"], { capture: true }).trim(),
  };
  await writeNotices(join(directory, "licenses"), {
    runtime: join(directory, "Helpers"),
    terminal,
  });
  await copyFile(join(root, "docs/cli.md"), join(directory, "README.md"));
  const out = join(stage, target.archive);
  const create = target.platform === "win32" ? ["-acf"] : ["-czf"];
  execFileSync("tar", [...create, out, "-C", stage, target.name], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  const hash = await sha256(out);
  await writeFile(out + ".sha256", hash + "  " + target.archive + "\n");
  // Test the unpacked product, including executable bits and relative paths.
  const relocated = await mkdtemp(join(stage, "verify with spaces-"));
  execFileSync("tar", ["-xf", out, "-C", relocated]);
  testTerminal(join(relocated, target.name, "kipivo" + target.ext), target);
  return [target.name, target.archive, target.archive + ".sha256"];
}
