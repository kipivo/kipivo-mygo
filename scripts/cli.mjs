import { defineCommand, runMain } from "citty";

export const rootCommand = defineCommand({
  meta: {
    name: "kipivo",
    description: "Kipivo MyGo workspace automation, diagnostics, and release CLI",
  },
  subCommands: {
    check: () => import("./commands/check.mjs").then((m) => m.checkCommand),
    db: () => import("./commands/db.mjs").then((m) => m.dbCommand),
    browser: () => import("./commands/browser.mjs").then((m) => m.browserCommand),
    start: () => import("./commands/start.mjs").then((m) => m.startCommand),
    turbo: () => import("./commands/turbo.mjs").then((m) => m.turboCommand),
    desktop: () => import("./commands/desktop.mjs").then((m) => m.default),
    doctor: () => import("./commands/doctor.mjs").then((m) => m.doctorCommand),
    ci: () => import("./commands/ci.mjs").then((m) => m.ciCommand),
    clean: () => import("./commands/clean.mjs").then((m) => m.cleanCommand),
    release: () => import("./commands/release.mjs").then((m) => m.releaseCommand),
  },
});

if (import.meta.main) {
  await runMain(rootCommand);
}
