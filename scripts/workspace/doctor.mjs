import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import pc from "picocolors";
import semver from "semver";
import { parse as parseToml } from "smol-toml";

const defaultRoot = path.resolve(import.meta.dirname, "../..");

function defaultExec(cmd, args) {
  const cargoBin = path.join(process.env.CARGO_HOME || path.join(homedir(), ".cargo"), "bin");
  const envPath = [cargoBin, process.env.PATH].filter(Boolean).join(path.delimiter);
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      env: { ...process.env, PATH: envPath },
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return null;
  }
}

export function parseExpectedVersions(root) {
  const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  const misePath = path.join(root, "mise.toml");
  const mise = existsSync(misePath) ? parseToml(readFileSync(misePath, "utf8")) : {};
  const goModPath = path.join(root, "go.mod");
  const goMod = existsSync(goModPath) ? readFileSync(goModPath, "utf8") : "";
  const coreCargoPath = path.join(root, "crates/core/Cargo.toml");
  const coreCargo = existsSync(coreCargoPath) ? parseToml(readFileSync(coreCargoPath, "utf8")) : {};
  const miseNode = typeof mise.tools?.node === "string" ? mise.tools.node : null;
  const miseBun = typeof mise.tools?.bun === "string" ? mise.tools.bun : null;
  const miseGo = typeof mise.tools?.go === "string" ? mise.tools.go : null;
  const rustVersion =
    typeof coreCargo.package?.["rust-version"] === "string"
      ? coreCargo.package["rust-version"]
      : null;
  return {
    nodeEngine: pkg.engines?.node ?? "24.x",
    pnpm: pkg.packageManager?.replace(/^pnpm@/, "") ?? null,
    miseNode,
    bun: miseBun,
    go: goMod.match(/^go\s+([0-9.]+)/m)?.[1] ?? miseGo,
    rust: rustVersion,
  };
}

function checkNode(nodeVersion, expected) {
  const parsed = semver.coerce(nodeVersion);
  const actual = parsed?.version ?? nodeVersion.replace(/^v/, "");
  const ok = Boolean(parsed && semver.satisfies(parsed, expected.nodeEngine));
  return {
    name: "node",
    status: ok ? "ok" : "fail",
    detail: `${actual} (expected ${expected.nodeEngine}${expected.miseNode ? `, mise ${expected.miseNode}` : ""})`,
  };
}

function checkPnpm(exec, expected) {
  const version = exec("pnpm", ["--version"]);
  return {
    name: "pnpm",
    status: !version ? "fail" : expected.pnpm && version !== expected.pnpm ? "warn" : "ok",
    detail: version
      ? `${version}${expected.pnpm ? ` (pinned ${expected.pnpm})` : ""}`
      : "not found on PATH",
  };
}

function checkGo(exec, expected) {
  const raw = exec("go", ["version"])?.match(/go([0-9.]+)/)?.[1] ?? null;
  const actual = semver.coerce(raw);
  const required = semver.coerce(expected.go);
  const outdated = Boolean(actual && required && semver.lt(actual, required));
  return {
    name: "go",
    status: !raw ? "fail" : outdated ? "warn" : "ok",
    detail: raw ? `${raw}${expected.go ? ` (go.mod ${expected.go})` : ""}` : "not found on PATH",
  };
}

function checkRust(exec, expected) {
  const cargo = exec("cargo", ["--version"]);
  const rustc = exec("rustc", ["--version"]);
  if (!cargo || !rustc) {
    return {
      name: "rust",
      status: "fail",
      detail: "cargo or rustc not found",
    };
  }
  const raw = rustc.match(/rustc\s+([0-9.]+)/)?.[1] ?? null;
  const actual = semver.coerce(raw);
  const required = semver.coerce(expected.rust);
  const outdated = Boolean(actual && required && semver.lt(actual, required));
  return {
    name: "rust",
    status: outdated ? "warn" : "ok",
    detail: `${rustc} / ${cargo}${expected.rust ? ` (msrv ${expected.rust})` : ""}`,
  };
}

function checkBun(exec, expected) {
  const version = exec("bun", ["--version"]);
  if (!version) {
    return {
      name: "bun",
      status: "info",
      detail: `not on PATH (desktop builds fetch pinned Bun ${expected.bun ?? "1.5.x"})`,
    };
  }
  const actual = semver.coerce(version);
  const required = semver.coerce(expected.bun);
  const outdated = Boolean(actual && required && semver.lt(actual, required));
  return {
    name: "bun",
    status: outdated ? "info" : "ok",
    detail: `${version}${expected.bun ? ` (pinned ${expected.bun} in release.json)` : ""}`,
  };
}

function checkDocker(exec) {
  const version = exec("docker", ["--version"]);
  return {
    name: "docker",
    status: version ? "ok" : "warn",
    detail: version ?? "not found (optional unless running local Postgres via db:up)",
  };
}

function checkPlaywright(root, exists) {
  const cached = exists(path.join(root, ".cache/playwright"));
  return {
    name: "playwright",
    status: cached ? "ok" : "info",
    detail: cached
      ? "cached in .cache/playwright"
      : "not cached (run pnpm test:browser:install for E2E)",
  };
}

function checkDesktopRuntime(root, exists, platform) {
  const staged = exists(path.join(root, "apps/desktop/.cache/runtime"));
  return {
    name: "desktop-runtime",
    status: staged ? "ok" : "info",
    detail:
      platform === "linux"
        ? "Linux is CLI-only (desktop runtime not required)"
        : staged
          ? "staged in apps/desktop/.cache/runtime"
          : "not staged (run pnpm prepare:host before dev:host)",
  };
}

export function collectDiagnostics({
  root = defaultRoot,
  exec = defaultExec,
  exists = existsSync,
  nodeVersion = process.version,
  platform = process.platform,
  arch = process.arch,
} = {}) {
  const expected = parseExpectedVersions(root);
  const checks = [
    checkNode(nodeVersion, expected),
    checkPnpm(exec, expected),
    checkBun(exec, expected),
    checkGo(exec, expected),
    checkRust(exec, expected),
    checkDocker(exec),
    checkPlaywright(root, exists),
    checkDesktopRuntime(root, exists, platform),
  ];
  return {
    platform: `${platform}-${arch}`,
    ok: checks.every((c) => c.status !== "fail"),
    checks,
  };
}

export function formatDiagnostics(report, { color = pc.isColorSupported } = {}) {
  const c = pc.createColors(color);
  const badges = {
    ok: c.green("[OK  ]"),
    warn: c.yellow("[WARN]"),
    fail: c.red("[FAIL]"),
    info: c.cyan("[INFO]"),
  };
  const lines = [c.bold(`Environment (${report.platform}):`)];
  for (const check of report.checks) {
    lines.push(`  ${badges[check.status]} ${check.name.padEnd(16)} ${check.detail}`);
  }
  return lines.join("\n");
}
