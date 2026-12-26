import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

const defaultRoot = path.resolve(import.meta.dirname, "../..");
const runtime = "apps/desktop/.cache/runtime";

function cleanCandidates({ cache, dist, turbo, deep, all }) {
  const selectAll = all || deep || (!cache && !dist && !turbo);
  const candidates = [];
  if (selectAll || cache) {
    candidates.push(deep ? "apps/desktop/.cache" : runtime, "coverage");
    candidates.push(deep ? "apps/cli/.cache" : "apps/cli/.cache/dev");
  }
  if (selectAll || dist) {
    candidates.push(
      "apps/desktop/dist",
      "apps/cli/dist",
      "apps/desktop/embed/app",
      "apps/api/.output",
      "apps/web/.output",
      "apps/relay/dist",
    );
  }
  if (selectAll || turbo) {
    candidates.push(".turbo");
  }
  if (deep) {
    candidates.push("target", ".cache");
  }

  return candidates;
}

export function planCleanTargets(root, options = {}) {
  const remove = [];
  const skipped = [];
  for (const relative of cleanCandidates(options)) {
    const fullPath = path.join(root, relative);
    if (!existsSync(fullPath)) continue;
    // Runtime is swapped as a whole. Its backup lives beside it in .cache.
    const publishingRuntime =
      relative === runtime && existsSync(path.join(path.dirname(fullPath), ".publishing"));
    if (publishingRuntime || existsSync(path.join(fullPath, ".publishing"))) {
      skipped.push({ path: relative, reason: "active .publishing reservation" });
      continue;
    }
    remove.push({ path: relative, fullPath });
  }
  return { remove, skipped };
}

export async function runClean({ root = defaultRoot, dryRun = false, ...options } = {}) {
  const plan = planCleanTargets(root, options);
  if (!dryRun) {
    for (const item of plan.remove) {
      await rm(item.fullPath, { recursive: true, force: true });
    }
  }
  return plan;
}
