import { defineDesktopCommand } from "./cwd.mjs";

export const generateCommand = defineDesktopCommand({
  meta: {
    name: "generate",
    description: "Regenerate typed WebView IPC bindings (src/bindings.gen.ts)",
  },
  async run() {
    const { runGenerateBindings } = await import("../lib/host-tasks.mjs");
    runGenerateBindings();
  },
});

export const checkHostCommand = defineDesktopCommand({
  meta: {
    name: "check-host",
    description: "Run gofmt, bindings drift check, go vet -tags=e2e, and go test -race",
  },
  async run({ rawArgs }) {
    const { runCheckHost } = await import("../check-host.mjs");
    const files = rawArgs.filter((arg) => !arg.startsWith("-"));
    await runCheckHost(files);
  },
});

export const benchHostCommand = defineDesktopCommand({
  meta: {
    name: "bench-host",
    description: "Measure median warm Go host recompile-and-link latency",
  },
  async run() {
    const { runBenchHost } = await import("../bench-host.mjs");
    await runBenchHost();
  },
});
