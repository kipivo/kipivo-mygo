import { appendFile } from "node:fs/promises";
import path from "node:path";
import { defineCommand, runMain } from "citty";
import pc from "picocolors";

const root = path.resolve(import.meta.dirname, "..");

function makeDbSubcommand(task, description) {
  return defineCommand({
    meta: { name: task, description },
    async run() {
      const { runCompose } = await import("./database/compose.mjs");
      await runCompose(task);
    },
  });
}

const checkCommand = defineCommand({
  meta: {
    name: "check",
    description: "Run lint, architecture, skills, Rust, desktop, or full workspace checks",
  },
  subCommands: {
    js: defineCommand({
      meta: { name: "js", description: "Run JS/TS workspace checks (bun run check)" },
      async run() {
        const { runWorkspaceChecks } = await import("./workspace/check.mjs");
        process.exitCode = await runWorkspaceChecks();
      },
    }),
    all: defineCommand({
      meta: {
        name: "all",
        description: "Run both JS/TS and desktop native checks (bun run check:all)",
      },
      async run() {
        const { runWorkspaceChecks } = await import("./workspace/check.mjs");
        process.exitCode = await runWorkspaceChecks({ all: true });
      },
    }),
    arch: defineCommand({
      meta: {
        name: "arch",
        description: "Verify package dependency and browser/server boundaries",
      },
      async run() {
        const { runArchitectureChecks } = await import("./architecture-checks/run.mjs");
        runArchitectureChecks(root);
      },
    }),
    skills: defineCommand({
      meta: {
        name: "skills",
        description: "Verify project skills, symlinks, and third-party pins",
      },
      async run() {
        const { runSkillChecks } = await import("./workspace/skills.mjs");
        runSkillChecks(root);
      },
    }),
    docs: defineCommand({
      meta: {
        name: "docs",
        description: "Verify Markdown relative links and heading anchors across docs and skills",
      },
      async run() {
        const { runDocLinkChecks } = await import("./workspace/doc-links.mjs");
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
        const { parseRustCheckArgs, runRustCheck } = await import("./workspace/rust.mjs");
        const { task, extra } = parseRustCheckArgs(args, rawArgs);
        runRustCheck(task, extra);
      },
    }),
    desktop: defineCommand({
      meta: { name: "desktop", description: "Run desktop host, bindings, and Rust checks" },
      async run() {
        const { runDesktopChecks } = await import("./workspace/check.mjs");
        process.exitCode = await runDesktopChecks();
      },
    }),
  },
});

const dbCommand = defineCommand({
  meta: { name: "db", description: "Manage the local Docker Compose PostgreSQL database" },
  subCommands: {
    setup: makeDbSubcommand("setup", "Initialize .env, start Postgres, and run Drizzle migrations"),
    up: makeDbSubcommand("up", "Start the local Postgres container and wait until healthy"),
    down: makeDbSubcommand("down", "Stop the local Postgres container"),
  },
});

const browserCommand = defineCommand({
  meta: {
    name: "browser",
    description: "Install Playwright Chromium or run production browser E2E tests",
  },
  subCommands: {
    install: defineCommand({
      meta: { name: "install", description: "Install Playwright Chromium into .cache/playwright" },
      async run({ rawArgs }) {
        const { runBrowser } = await import("./workspace/browser.mjs");
        runBrowser("install", rawArgs);
      },
    }),
    test: defineCommand({
      meta: { name: "test", description: "Run Playwright browser E2E tests" },
      async run({ rawArgs }) {
        const { runBrowser } = await import("./workspace/browser.mjs");
        runBrowser("test", rawArgs);
      },
    }),
  },
});

const startCommand = defineCommand({
  meta: { name: "start", description: "Start a built production Nitro service (web or api)" },
  args: {
    service: { type: "positional", description: "Service to start: web or api", required: true },
  },
  async run({ args }) {
    const { runCheck } = await import("./workspace/check.mjs");
    process.exitCode = await runCheck([
      "bun",
      "--no-env-file",
      path.join(root, "scripts/workspace/start.mjs"),
      String(args.service),
    ]);
  },
});

const turboCommand = defineCommand({
  meta: {
    name: "turbo",
    description: "Run Turborepo tasks with isolated cache dir and platform build key",
  },
  async run({ rawArgs }) {
    const { runTurbo } = await import("./workspace/turbo.mjs");
    runTurbo(rawArgs);
  },
});

const doctorCommand = defineCommand({
  meta: {
    name: "doctor",
    description:
      "Check local Node, Bun, Go, Rust, Docker, Playwright, and desktop helper readiness",
  },
  args: {
    json: {
      type: "boolean",
      description: "Print machine-readable JSON diagnostics",
      default: false,
    },
  },
  async run({ args }) {
    const { collectDiagnostics, formatDiagnostics } = await import("./workspace/doctor.mjs");
    const report = collectDiagnostics();
    console.log(args.json ? JSON.stringify(report, null, 2) : formatDiagnostics(report));
    if (!report.ok) process.exitCode = 1;
  },
});

const ciCommand = defineCommand({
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
        head: { type: "string", description: "Head git ref", default: "HEAD" },
        "github-output": {
          type: "boolean",
          description: "Append desktop=true|false to GITHUB_OUTPUT when set",
          default: false,
        },
      },
      async run({ args }) {
        const { detectDesktopChanges } = await import("./workspace/ci-detect.mjs");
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

const cleanCommand = defineCommand({
  meta: {
    name: "clean",
    description:
      "Safely remove local build outputs and caches while protecting .publishing backups",
  },
  args: {
    cache: {
      type: "boolean",
      description: "Clean local runtime and coverage caches",
      default: false,
    },
    dist: {
      type: "boolean",
      description: "Clean app dist, embed, and Nitro .output directories",
      default: false,
    },
    turbo: { type: "boolean", description: "Clean local .turbo cache directory", default: false },
    deep: {
      type: "boolean",
      description: "Also remove Rust target/, Playwright .cache/, and desktop download caches",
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
    const { runClean } = await import("./workspace/clean.mjs");
    const plan = await runClean({
      cache: Boolean(args.cache),
      dist: Boolean(args.dist),
      turbo: Boolean(args.turbo),
      deep: Boolean(args.deep),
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

const releaseCommand = defineCommand({
  meta: {
    name: "release",
    description: "Desktop release metadata and helper maintenance commands",
  },
  subCommands: {
    "bump-helper": defineCommand({
      meta: {
        name: "bump-helper",
        description:
          "Fetch verified Bun/ripgrep SHA-256 digests and update release.json (+ mise.toml)",
      },
      args: {
        bun: { type: "string", description: "Target Bun semver (e.g. 1.5.1)" },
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
        const { runBumpHelper } = await import("../apps/desktop/scripts/lib/bump-helper.mjs");
        const next = await runBumpHelper({
          root,
          bunVersion: args.bun ? String(args.bun) : undefined,
          ripgrepVersion: args.ripgrep ? String(args.ripgrep) : undefined,
          bumpBuild: Boolean(args["bump-build"]),
          dryRun: Boolean(args["dry-run"]),
        });
        if (args["dry-run"]) {
          console.log(JSON.stringify(next, null, 2));
        } else {
          console.log(
            `Updated release catalog: buildNumber=${next.buildNumber}, bun=${next.bun}, ripgrep=${next.ripgrep}`,
          );
        }
      },
    }),
  },
});

export const rootCommand = defineCommand({
  meta: {
    name: "kipivo",
    description: "Kipivo MyGo workspace automation, diagnostics, and release CLI",
  },
  subCommands: {
    check: async () => checkCommand,
    db: async () => dbCommand,
    browser: async () => browserCommand,
    start: async () => startCommand,
    turbo: async () => turboCommand,
    desktop: () => import("../apps/desktop/scripts/cli.mjs").then((m) => m.desktopCommand),
    terminal: async () =>
      defineCommand({
        meta: {
          name: "terminal",
          description: "Test the Go CLI and inline TUI with local fixtures",
        },
        args: { task: { type: "positional", required: true, description: "test" } },
        async run({ args }) {
          if (args.task !== "test") throw new Error("Expected terminal test");
          const { runTerminal } = await import("./terminal/run.mjs");
          await runTerminal("test", []);
        },
      }),
    doctor: async () => doctorCommand,
    ci: async () => ciCommand,
    clean: async () => cleanCommand,
    release: async () => releaseCommand,
  },
});

if (import.meta.main) {
  await runMain(rootCommand);
}
