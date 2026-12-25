import { defineCommand } from "citty";

export const browserCommand = defineCommand({
  meta: {
    name: "browser",
    description: "Install Playwright Chromium or run production browser E2E tests",
  },
  subCommands: {
    install: defineCommand({
      meta: { name: "install", description: "Install Playwright Chromium into .cache/playwright" },
      async run({ rawArgs }) {
        const { runBrowser } = await import("../workspace/browser.mjs");
        runBrowser("install", rawArgs);
      },
    }),
    test: defineCommand({
      meta: { name: "test", description: "Run Playwright browser E2E tests" },
      async run({ rawArgs }) {
        const { runBrowser } = await import("../workspace/browser.mjs");
        runBrowser("test", rawArgs);
      },
    }),
  },
});
