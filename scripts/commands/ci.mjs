import { appendFile } from "node:fs/promises";
import { defineCommand } from "citty";

export const ciCommand = defineCommand({
  meta: {
    name: "ci",
    description: "CI helper subcommands (local change detection and output formatting)",
  },
  subCommands: {
    "detect-desktop": defineCommand({
      meta: {
        name: "detect-desktop",
        description: "Determine whether changes since a base commit require desktop native checks",
      },
      args: {
        base: {
          type: "string",
          description: "Base git commit SHA or ref (defaults to origin/canary)",
          default: "origin/canary",
        },
        head: {
          type: "string",
          description: "Head git ref",
          default: "HEAD",
        },
        "github-output": {
          type: "boolean",
          description: "Append desktop=true|false to GITHUB_OUTPUT when set",
          default: false,
        },
      },
      async run({ args }) {
        const { detectDesktopChanges } = await import("../workspace/ci-detect.mjs");
        const result = detectDesktopChanges({
          base: args.base ? String(args.base) : undefined,
          head: String(args.head || "HEAD"),
        });
        console.log(`desktop=${result.desktop} (${result.reason})`);
        if (args["github-output"] && process.env.GITHUB_OUTPUT) {
          await appendFile(process.env.GITHUB_OUTPUT, `desktop=${result.desktop}\n`);
        }
      },
    }),
  },
});
