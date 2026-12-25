import { defineCommand, runMain } from "citty";

export const desktopCommand = defineCommand({
  meta: {
    name: "desktop",
    description: "Kipivo MyGo desktop build, host checks, packaging, and test tasks",
  },
  subCommands: {
    dev: () => import("./commands/dev.mjs").then((m) => m.devCommand),
    "dev-host": () => import("./commands/dev.mjs").then((m) => m.devHostCommand),
    runtime: () => import("./commands/runtime.mjs").then((m) => m.runtimeCommand),
    generate: () => import("./commands/host.mjs").then((m) => m.generateCommand),
    "check-host": () => import("./commands/host.mjs").then((m) => m.checkHostCommand),
    "bench-host": () => import("./commands/host.mjs").then((m) => m.benchHostCommand),
    bundle: () => import("./commands/release.mjs").then((m) => m.bundleCommand),
    "verify-bundle": () => import("./commands/release.mjs").then((m) => m.verifyBundleCommand),
    e2e: () => import("./commands/test.mjs").then((m) => m.e2eCommand),
    smoke: () => import("./commands/test.mjs").then((m) => m.smokeCommand),
    integrations: () => import("./commands/test.mjs").then((m) => m.integrationsCommand),
  },
});

if (import.meta.main) {
  await runMain(desktopCommand);
}
