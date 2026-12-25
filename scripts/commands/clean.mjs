import { defineCommand } from "citty";
import pc from "picocolors";

export const cleanCommand = defineCommand({
  meta: {
    name: "clean",
    description:
      "Safely remove local build outputs and caches while protecting .publishing backups",
  },
  args: {
    cache: {
      type: "boolean",
      description: "Clean local worker, runtime, and coverage caches",
      default: false,
    },
    dist: {
      type: "boolean",
      description: "Clean app dist, embed, and Nitro .output directories",
      default: false,
    },
    turbo: {
      type: "boolean",
      description: "Clean local .turbo cache directory",
      default: false,
    },
    all: {
      type: "boolean",
      description: "Clean cache, dist, and turbo targets (default if no flag given)",
      default: false,
    },
    "dry-run": {
      type: "boolean",
      description: "List targets without deleting files",
      default: false,
    },
  },
  async run({ args }) {
    const { runClean } = await import("../workspace/clean.mjs");
    const plan = await runClean({
      cache: Boolean(args.cache),
      dist: Boolean(args.dist),
      turbo: Boolean(args.turbo),
      all: Boolean(args.all),
      dryRun: Boolean(args["dry-run"]),
    });
    const verb = args["dry-run"] ? pc.cyan("Would remove") : pc.green("Removed");
    for (const item of plan.remove) console.log(`${verb}: ${item.path}`);
    for (const item of plan.skipped) {
      console.warn(`${pc.yellow("Skipped")}: ${item.path} (${item.reason})`);
    }
    if (!plan.remove.length && !plan.skipped.length) console.log(pc.dim("Nothing to clean."));
  },
});
