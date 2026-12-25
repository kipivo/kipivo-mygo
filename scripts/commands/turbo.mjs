import { defineCommand } from "citty";

export const turboCommand = defineCommand({
  meta: {
    name: "turbo",
    description: "Run Turborepo tasks with isolated cache dir and platform build key",
  },
  async run({ rawArgs }) {
    const { runTurbo } = await import("../workspace/turbo.mjs");
    runTurbo(rawArgs);
  },
});
