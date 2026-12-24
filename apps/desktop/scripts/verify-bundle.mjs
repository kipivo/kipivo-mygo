import { appendFile } from "node:fs/promises";
import { resolve } from "node:path";
import { extractAndVerifyBundle } from "./lib/bundle-verify.mjs";

const files = await extractAndVerifyBundle({});
if (process.env.GITHUB_OUTPUT) {
  await appendFile(
    process.env.GITHUB_OUTPUT,
    `zip=${resolve(files.zipPath)}\nmanifest=${resolve(files.manifestPath)}\n`,
  );
}
