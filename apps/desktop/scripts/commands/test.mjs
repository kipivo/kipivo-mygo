import { defineDesktopCommand } from "./cwd.mjs";

export const e2eCommand = defineDesktopCommand({
  meta: {
    name: "e2e",
    description: "Run desktop WebView E2E tests against prebuilt host artifacts",
  },
  async run() {
    const { testDesktop } = await import("../lib/desktop-tests.mjs");
    testDesktop();
  },
});

export const smokeCommand = defineDesktopCommand({
  meta: {
    name: "smoke",
    description: "Run packaged macOS app startup and bundle smoke verification",
  },
  async run() {
    const { runDesktopSmoke } = await import("../smoke.mjs");
    await runDesktopSmoke();
  },
});

export const integrationsCommand = defineDesktopCommand({
  meta: {
    name: "integrations",
    description: "Run live desktop integration tests (Pi, Codex, and API device login)",
  },
  async run() {
    const { runDesktopIntegrations } = await import("../lib/host-tasks.mjs");
    runDesktopIntegrations();
  },
});
