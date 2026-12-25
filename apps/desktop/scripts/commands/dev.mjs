import { defineDesktopCommand } from "./cwd.mjs";

export const devCommand = defineDesktopCommand({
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
      const { runPrepareRuntime } = await import("../runtime.mjs");
      await runPrepareRuntime();
    }
    const { runDesktopDev } = await import("../dev.mjs");
    await runDesktopDev({ testing: Boolean(args.test) });
  },
});

export const devHostCommand = defineDesktopCommand({
  meta: {
    name: "dev-host",
    description: "Run the Go desktop host directly against prebuilt UI and worker artifacts",
  },
  async run() {
    const { runDevHost } = await import("../lib/host-tasks.mjs");
    await runDevHost();
  },
});
