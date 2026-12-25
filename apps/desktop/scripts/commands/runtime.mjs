import { defineDesktopCommand } from "./cwd.mjs";

export const runtimeCommand = defineDesktopCommand({
  meta: {
    name: "runtime",
    description:
      "Stage verified kipivo-agent (Bun AOT), ripgrep, and kipivo-core helpers into .cache/runtime",
  },
  async run() {
    const { runPrepareRuntime } = await import("../runtime.mjs");
    await runPrepareRuntime();
  },
});
