import { defineCommand } from "citty";

function makeDbSubcommand(task, description) {
  return defineCommand({
    meta: { name: task, description },
    async run() {
      const { runCompose } = await import("../database/compose.mjs");
      await runCompose(task);
    },
  });
}

export const dbCommand = defineCommand({
  meta: {
    name: "db",
    description: "Manage the local Docker Compose PostgreSQL database",
  },
  subCommands: {
    setup: makeDbSubcommand("setup", "Initialize .env, start Postgres, and run Drizzle migrations"),
    up: makeDbSubcommand("up", "Start the local Postgres container and wait until healthy"),
    down: makeDbSubcommand("down", "Stop the local Postgres container"),
  },
});
