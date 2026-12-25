import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import path from "node:path";

const defaultRoot = path.resolve(import.meta.dirname, "../..");

export function planCleanTargets(
  root,
  { cache = false, dist = false, turbo = false, all = false } = {},
) {
  const selectAll = all || (!cache && !dist && !turbo);
  const candidates = [];
  if (selectAll || cache) {
    candidates.push("apps/desktop/.cache/worker", "apps/desktop/.cache/runtime", "coverage");
  }
  if (selectAll || dist) {
    candidates.push(
      "apps/desktop/dist",
      "apps/desktop/embed/app",
      "apps/api/.output",
      "apps/web/.output",
      "apps/relay/dist",
    );
  }
  if (selectAll || turbo) {
    candidates.push(".turbo");
  }

  const remove = [];
  const skipped = [];
  for (const relative of candidates) {
    const fullPath = path.join(root, relative);
    if (!existsSync(fullPath)) continue;
    // Never remove a directory containing an interrupted atomic publish reservation.
    if (existsSync(path.join(fullPath, ".publishing"))) {
      skipped.push({ path: relative, reason: "contains active .publishing reservation" });
      continue;
    }
    remove.push({ path: relative, fullPath });
  }
  return { remove, skipped };
}

export async function runClean({
  root = defaultRoot,
  cache = false,
  dist = false,
  turbo = false,
  all = false,
  dryRun = false,
} = {}) {
  const plan = planCleanTargets(root, { cache, dist, turbo, all });
  if (!dryRun) {
    for (const item of plan.remove) {
      await rm(item.fullPath, { recursive: true, force: true });
    }
  }
  return plan;
}
