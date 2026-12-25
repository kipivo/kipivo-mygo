import { execFileSync } from "node:child_process";
import path from "node:path";

const defaultRoot = path.resolve(import.meta.dirname, "../..");

// Mirrors the desktop change-detection list in .github/workflows/ci.yml.
export const DESKTOP_WATCH_PREFIXES = [
  "apps/desktop/",
  "crates/",
  "internal/",
  "packages/agent/",
  "packages/tsconfig/",
  "scripts/architecture-checks/",
  "scripts/workspace/",
  "scripts/commands/",
  "tests/fixtures/",
  ".github/actions/setup-workspace/",
  ".github/workflows/",
];

export const DESKTOP_WATCH_FILES = new Set([
  "Cargo.toml",
  "Cargo.lock",
  "go.mod",
  "go.sum",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "scripts/cli.mjs",
  "turbo.json",
  "mise.toml",
]);

export function shouldRunDesktopChecks(changedFiles) {
  for (const raw of changedFiles) {
    const file = raw.replaceAll("\\", "/").replace(/^\.\//, "");
    if (!file) continue;
    if (DESKTOP_WATCH_FILES.has(file)) return true;
    if (DESKTOP_WATCH_PREFIXES.some((prefix) => file.startsWith(prefix))) return true;
  }
  return false;
}

export function detectDesktopChanges({ root = defaultRoot, base, head = "HEAD" } = {}) {
  if (!base) return { desktop: true, reason: "no-base", changed: [] };
  try {
    execFileSync("git", ["cat-file", "-e", `${base}^{commit}`], {
      cwd: root,
      stdio: "ignore",
    });
  } catch {
    return { desktop: true, reason: "unknown-base", changed: [] };
  }
  const output = execFileSync("git", ["diff", "--name-only", base, head], {
    cwd: root,
    encoding: "utf8",
  });
  const changed = output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const desktop = shouldRunDesktopChecks(changed);
  return { desktop, reason: desktop ? "matched" : "unchanged", changed };
}
