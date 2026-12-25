import { defineCommand } from "citty";

export const startCommand = defineCommand({
  meta: {
    name: "start",
    description: "Start a built production Nitro service (web or api)",
  },
  args: {
    service: {
      type: "positional",
      description: "Service to start: web or api",
      required: true,
    },
  },
  async run({ args }) {
    const { runStartService } = await import("../workspace/start.mjs");
    await runStartService(String(args.service));
  },
});
