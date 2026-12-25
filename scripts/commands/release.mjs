import path from "node:path";
import { defineCommand } from "citty";

const root = path.resolve(import.meta.dirname, "../..");

export const releaseCommand = defineCommand({
  meta: {
    name: "release",
    description: "Desktop release metadata and helper maintenance commands",
  },
  subCommands: {
    "bump-helper": defineCommand({
      meta: {
        name: "bump-helper",
        description:
          "Fetch verified Node/ripgrep SHA-256 digests and update release.json (+ mise.toml)",
      },
      args: {
        node: { type: "string", description: "Target Node.js semver (e.g. 24.25.0)" },
        ripgrep: { type: "string", description: "Target ripgrep semver (e.g. 16.1.0)" },
        "bump-build": {
          type: "boolean",
          description: "Increment buildNumber in apps/desktop/scripts/release.json",
          default: false,
        },
        "dry-run": {
          type: "boolean",
          description: "Print the updated catalog without writing files",
          default: false,
        },
      },
      async run({ args }) {
        const { runBumpHelper } = await import("../../apps/desktop/scripts/lib/bump-helper.mjs");
        const next = await runBumpHelper({
          root,
          nodeVersion: args.node ? String(args.node) : undefined,
          ripgrepVersion: args.ripgrep ? String(args.ripgrep) : undefined,
          bumpBuild: Boolean(args["bump-build"]),
          dryRun: Boolean(args["dry-run"]),
        });
        if (args["dry-run"]) {
          console.log(JSON.stringify(next, null, 2));
        } else {
          console.log(
            `Updated release catalog: buildNumber=${next.buildNumber}, node=${next.node}, ripgrep=${next.ripgrep}`,
          );
        }
      },
    }),
  },
});
