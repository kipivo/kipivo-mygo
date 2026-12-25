import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineCommand, runMain } from "citty";

export const desktopRoot = resolve(import.meta.dirname, "..");

export async function withDesktopCwd(fn) {
  const previous = process.cwd();
  if (resolve(previous) !== desktopRoot) process.chdir(desktopRoot);
  try {
    return await fn();
  } finally {
    if (resolve(process.cwd()) !== resolve(previous)) process.chdir(previous);
  }
}

export function defineDesktopCommand(config) {
  const { run, ...rest } = config;
  return defineCommand({
    ...rest,
    ...(run ? { run: (ctx) => withDesktopCwd(() => run(ctx)) } : {}),
  });
}

const devCommand = defineDesktopCommand({
  meta: {
    name: "dev",
    description: "Prepare helpers and launch the desktop app with Vite Fast Refresh",
  },
  args: {
    test: {
      type: "boolean",
      description: "Run the automated HMR regression test instead of interactive dev mode",
      default: false,
    },
    "skip-runtime": {
      type: "boolean",
      description: "Skip preparing local helpers before starting dev mode",
      default: false,
    },
  },
  async run({ args }) {
    if (!args.test && !args["skip-runtime"]) {
      const { runPrepareRuntime } = await import("./runtime.mjs");
      await runPrepareRuntime();
    }
    const { runDesktopDev } = await import("./dev.mjs");
    await runDesktopDev({ testing: Boolean(args.test) });
  },
});

const devHostCommand = defineDesktopCommand({
  meta: {
    name: "dev-host",
    description: "Run the Go desktop host directly against prebuilt UI and worker artifacts",
  },
  async run() {
    const { runDevHost } = await import("./lib/host-tasks.mjs");
    await runDevHost();
  },
});

const runtimeCommand = defineDesktopCommand({
  meta: {
    name: "runtime",
    description:
      "Stage verified kipivo-agent (Bun AOT), ripgrep, and kipivo-core helpers into .cache/runtime",
  },
  async run() {
    const { runPrepareRuntime } = await import("./runtime.mjs");
    await runPrepareRuntime();
  },
});

const generateCommand = defineDesktopCommand({
  meta: {
    name: "generate",
    description: "Regenerate typed WebView IPC bindings (src/bindings.gen.ts)",
  },
  async run() {
    const { runGenerateBindings } = await import("./lib/host-tasks.mjs");
    runGenerateBindings();
  },
});

const checkHostCommand = defineDesktopCommand({
  meta: {
    name: "check-host",
    description: "Run gofmt, bindings drift check, go vet -tags=e2e, and go test -race",
  },
  async run({ rawArgs }) {
    const { runCheckHost } = await import("./check-host.mjs");
    const files = rawArgs.filter((arg) => !arg.startsWith("-"));
    await runCheckHost(files);
  },
});

const benchHostCommand = defineDesktopCommand({
  meta: {
    name: "bench-host",
    description: "Measure median warm Go host recompile-and-link latency",
  },
  async run() {
    const { runBenchHost } = await import("./bench-host.mjs");
    await runBenchHost();
  },
});

const bundleCommand = defineDesktopCommand({
  meta: {
    name: "bundle",
    description: "Build, verify, and publish the signed macOS app or portable Windows ZIP",
  },
  async run() {
    const { runDesktopBundle } = await import("./bundle.mjs");
    await runDesktopBundle();
  },
});

const verifyBundleCommand = defineDesktopCommand({
  meta: {
    name: "verify-bundle",
    description: "Extract and verify the packaged desktop archive and release manifest",
  },
  async run() {
    const { extractAndVerifyBundle } = await import("./lib/bundle-verify.mjs");
    const files = await extractAndVerifyBundle({});
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(
        process.env.GITHUB_OUTPUT,
        `zip=${resolve(files.zipPath)}\nmanifest=${resolve(files.manifestPath)}\n`,
      );
    }
  },
});

const e2eCommand = defineDesktopCommand({
  meta: {
    name: "e2e",
    description: "Run desktop WebView E2E tests against prebuilt host artifacts",
  },
  async run() {
    const { testDesktop } = await import("./lib/desktop-tests.mjs");
    testDesktop();
  },
});

const smokeCommand = defineDesktopCommand({
  meta: {
    name: "smoke",
    description: "Run packaged macOS app startup and bundle smoke verification",
  },
  async run() {
    const { runDesktopSmoke } = await import("./smoke.mjs");
    await runDesktopSmoke();
  },
});

const integrationsCommand = defineDesktopCommand({
  meta: {
    name: "integrations",
    description: "Run live desktop integration tests (Pi, Codex, and API device login)",
  },
  async run() {
    const { runDesktopIntegrations } = await import("./lib/host-tasks.mjs");
    runDesktopIntegrations();
  },
});

export const desktopCommand = defineCommand({
  meta: {
    name: "desktop",
    description: "Kipivo MyGo desktop build, host checks, packaging, and test tasks",
  },
  subCommands: {
    dev: async () => devCommand,
    "dev-host": async () => devHostCommand,
    runtime: async () => runtimeCommand,
    generate: async () => generateCommand,
    "check-host": async () => checkHostCommand,
    "bench-host": async () => benchHostCommand,
    bundle: async () => bundleCommand,
    "verify-bundle": async () => verifyBundleCommand,
    e2e: async () => e2eCommand,
    smoke: async () => smokeCommand,
    integrations: async () => integrationsCommand,
  },
});

if (import.meta.main) {
  await runMain(desktopCommand);
}
