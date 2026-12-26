import { spawnSync } from "node:child_process";
import path from "node:path";

const defaultRoot = path.resolve(import.meta.dirname, "../..");
const desktopPaths = [
  "apps/cli/",
  "apps/desktop/",
  "crates/",
  "internal/",
  "packages/agent/",
  "packages/tsconfig/",
  "scripts/architecture-checks/",
  "scripts/workspace/",
  "scripts/terminal/",
  "scripts/cli.mjs",
  "tests/fixtures/",
  ".github/actions/setup-workspace/",
  ".github/workflows/",
  "Cargo.*",
  "go.*",
  "package.json",
  "bun.lock",
  "bunfig.toml",
  "turbo.json",
  "mise.toml",
];

export function detectDesktopChanges({ root = defaultRoot, base, head = "HEAD" } = {}) {
  if (!base) return { desktop: true, reason: "no-base" };
  // Filter in Git so both sides of a move count, independent of path quoting and diff size.
  const { status, error } = spawnSync(
    "git",
    [
      "diff",
      "--quiet",
      "--no-renames",
      "--end-of-options",
      `${base}^{commit}`,
      `${head}^{commit}`,
      "--",
      ...desktopPaths,
    ],
    { cwd: root, stdio: "ignore" },
  );
  if (error) throw error;
  if (status === 0) return { desktop: false, reason: "unchanged" };
  // New or rewritten branches may not have a reachable base. Check them in full.
  return { desktop: true, reason: status === 1 ? "matched" : "unknown-revision" };
}
