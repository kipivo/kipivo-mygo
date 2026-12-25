import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { defineDesktopCommand } from "./cwd.mjs";

export const bundleCommand = defineDesktopCommand({
  meta: {
    name: "bundle",
    description: "Build, verify, and publish the signed macOS app or portable Windows ZIP",
  },
  async run() {
    const { runDesktopBundle } = await import("../bundle.mjs");
    await runDesktopBundle();
  },
});

export const verifyBundleCommand = defineDesktopCommand({
  meta: {
    name: "verify-bundle",
    description: "Extract and verify the packaged desktop archive and release manifest",
  },
  async run() {
    const { extractAndVerifyBundle } = await import("../lib/bundle-verify.mjs");
    const files = await extractAndVerifyBundle({});
    if (process.env.GITHUB_OUTPUT) {
      await appendFile(
        process.env.GITHUB_OUTPUT,
        `zip=${resolve(files.zipPath)}\nmanifest=${resolve(files.manifestPath)}\n`,
      );
    }
  },
});
