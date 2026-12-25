import path from "node:path";
import { defineCommand } from "citty";

const root = path.resolve(import.meta.dirname, "../..");
const rustTasks = new Set(["all", "fmt", "test"]);

export function parseRustCheckArgs(args, rawArgs = []) {
  if (rawArgs.length > 0 && rustTasks.has(rawArgs[0])) {
    return { task: rawArgs[0], extra: rawArgs.slice(1) };
  }
  const task = String(args?.task || "all");
  return { task, extra: rawArgs };
}

export const checkCommand = defineCommand({
  meta: {
    name: "check",
    description: "Run lint, architecture, skills, Rust, desktop, or full workspace checks",
  },
  subCommands: {
    js: defineCommand({
      meta: { name: "js", description: "Run JS/TS workspace checks (bun run check)" },
      async run() {
        const { runWorkspaceChecks } = await import("../workspace/check.mjs");
        runWorkspaceChecks({ all: false });
      },
    }),
    all: defineCommand({
      meta: {
        name: "all",
        description: "Run both JS/TS and desktop native checks (bun run check:all)",
      },
      async run() {
        const { runWorkspaceChecks } = await import("../workspace/check.mjs");
        runWorkspaceChecks({ all: true });
      },
    }),
    arch: defineCommand({
      meta: {
        name: "arch",
        description: "Verify package dependency and browser/server boundaries",
      },
      async run() {
        const { runArchitectureChecks } = await import("../architecture-checks/run.mjs");
        runArchitectureChecks(root);
      },
    }),
    skills: defineCommand({
      meta: {
        name: "skills",
        description: "Verify project skills, symlinks, and third-party pins",
      },
      async run() {
        const { runSkillChecks } = await import("../workspace/skills.mjs");
        runSkillChecks(root);
      },
    }),
    docs: defineCommand({
      meta: {
        name: "docs",
        description: "Verify Markdown relative links and heading anchors across docs and skills",
      },
      async run() {
        const { runDocLinkChecks } = await import("../workspace/doc-links.mjs");
        runDocLinkChecks(root);
      },
    }),
    rust: defineCommand({
      meta: { name: "rust", description: "Run Cargo fmt, clippy, and workspace tests" },
      args: {
        task: {
          type: "positional",
          description: "Rust check mode: all, fmt, or test",
          default: "all",
        },
      },
      async run({ args, rawArgs }) {
        const { runRustCheck } = await import("../workspace/check-rust.mjs");
        const { task, extra } = parseRustCheckArgs(args, rawArgs);
        runRustCheck(task, extra);
      },
    }),
    desktop: defineCommand({
      meta: { name: "desktop", description: "Run desktop host, bindings, and Rust checks" },
      async run() {
        const { runPnpm } = await import("../workspace/check.mjs");
        runPnpm("run", "check:desktop");
      },
    }),
  },
});
