import { spawn, spawnSync } from "node:child_process";
import { assertGoCommand, buildToolchainEnv, GoPurpose } from "./environment.mjs";
import { releaseOrigin } from "./release-site.mjs";
import { appVersion } from "./release.mjs";
import { resolveDesktopTarget } from "./target.mjs";

export { GoPurpose } from "./environment.mjs";

const versionFlag = "-X main.appVersion=" + appVersion;
const RELEASE_LDFLAGS = "-s -w -X github.com/egoist/mygo.production=1 " + versionFlag;

export function planGo({
  target = resolveDesktopTarget(),
  purpose,
  args,
  webOrigin,
  extraEnv = {},
  baseEnv = process.env,
}) {
  if (!Array.isArray(args) || args.length === 0 || typeof args[0] !== "string") {
    throw new Error("Go arguments must begin with a subcommand");
  }
  const [command, ...rest] = args;
  assertGoCommand(purpose, command);
  if (
    purpose !== GoPurpose.RELEASE &&
    rest.some((arg) => /^--?(?:trimpath|buildvcs)(?:=|$)/.test(arg))
  ) {
    throw new Error("Go task cannot override shared build flags");
  }
  if (purpose === GoPurpose.GENERATE && !extraEnv.MYGO_GENERATE) {
    throw new Error("Binding generation requires a non-empty extraEnv.MYGO_GENERATE path");
  }
  // The bundle task selects the output path. Only this planner selects the
  // release entry point and flags, including flags omitted from Go build info.
  if (purpose === GoPurpose.RELEASE) {
    if (
      rest.length !== 3 ||
      rest[0] !== "-o" ||
      typeof rest[1] !== "string" ||
      !rest[1] ||
      rest[2] !== "."
    ) {
      throw new Error("Release builds require exactly go build -o <output> .");
    }
    const site = releaseOrigin(webOrigin);
    rest.unshift(
      "-ldflags",
      RELEASE_LDFLAGS +
        (target.platform === "win32" ? " -H=windowsgui" : "") +
        " -X kipivo-mygo/internal/host.packagedSite=" +
        site,
    );
  }

  if (purpose === GoPurpose.DEV) {
    // Go uses the last -ldflags value. Preserve the live WebView's port.
    const flags = rest.indexOf("-ldflags");
    if (flags === -1) rest.unshift("-ldflags", versionFlag);
    else rest[flags + 1] += " " + versionFlag;
  }

  const env = buildToolchainEnv(target, { purpose, extra: extraEnv, base: baseEnv });
  const plannedArgs =
    purpose === GoPurpose.INSPECT
      ? [command, ...rest]
      : [
          command,
          // MyGo reads Go source files during binding generation to preserve parameter names and JSDoc.
          purpose === GoPurpose.GENERATE ? "-trimpath=false" : "-trimpath",
          "-buildvcs=false",
          ...rest,
        ];

  return Object.freeze({
    file: "go",
    args: Object.freeze(plannedArgs),
    env,
    purpose,
  });
}

export function planBindings({ target, output }) {
  return planGo({
    target,
    purpose: GoPurpose.GENERATE,
    args: ["run", "."],
    extraEnv: { MYGO_GENERATE: output },
  });
}

export function planRelease({ target, output, webOrigin }) {
  return planGo({
    target,
    purpose: GoPurpose.RELEASE,
    webOrigin,
    args: ["build", "-o", output, "."],
  });
}

export function runGo(plan, { cwd, capture = false, failureDetail } = {}) {
  const result = spawnSync(plan.file, plan.args, {
    cwd,
    env: plan.env,
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    ...(capture && { encoding: "utf8", maxBuffer: 16 * 1024 * 1024 }),
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    let detail = capture && result.stderr?.trim() ? `: ${result.stderr.trim()}` : "";
    if (capture && failureDetail) detail += failureDetail(result.stdout);
    throw new Error(`go ${plan.args[0]} failed (${result.signal ?? result.status})${detail}`);
  }
  return capture ? result.stdout : undefined;
}

export function spawnGo(plan, { cwd, stdio = "inherit" } = {}) {
  return spawn(plan.file, plan.args, {
    cwd,
    stdio,
    env: plan.env,
  });
}

export function waitForGoProcess(proc) {
  return new Promise((resolve, reject) => {
    proc.once("error", reject);
    proc.once("exit", (code, signal) => resolve([code, signal]));
  });
}

export function readGoBuildInfo(
  binary,
  { target = resolveDesktopTarget(), baseEnv = process.env } = {},
) {
  const plan = planGo({
    target,
    purpose: GoPurpose.INSPECT,
    args: ["version", "-m", "-json", binary],
    baseEnv,
  });
  return JSON.parse(runGo(plan, { capture: true }));
}

export function readGoRoot({ target = resolveDesktopTarget(), baseEnv = process.env } = {}) {
  const plan = planGo({
    target,
    purpose: GoPurpose.INSPECT,
    args: ["env", "GOROOT"],
    baseEnv,
  });
  return runGo(plan, { capture: true }).trim();
}
