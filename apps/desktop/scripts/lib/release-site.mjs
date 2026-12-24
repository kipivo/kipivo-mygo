import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

const workspaceEnv = new URL("../../../../.env", import.meta.url);

// Read one public setting without loading database or API credentials into the build.
export function readReleaseSite({ file = workspaceEnv, env = process.env } = {}) {
  if (env.APP_URL !== undefined) return releaseOrigin(env.APP_URL);
  let value;
  try {
    value = parseEnv(readFileSync(file, "utf8")).APP_URL;
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
  return releaseOrigin(value);
}

export function releaseOrigin(value = "https://mygo.kipivo.com") {
  // Restrict the input before URL normalization and before interpolating it in -ldflags.
  if (typeof value === "string" && /^https:\/\/(?:[a-z0-9.-]+|\[::1\])(?::\d+)?\/?$/i.test(value)) {
    const url = URL.parse(value);
    if (url && url.port !== "0" && url.hostname.length <= 253) {
      const label = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
      if (url.hostname === "[::1]" || url.hostname.split(".").every((part) => label.test(part))) {
        return url.origin;
      }
    }
  }
  throw new Error("APP_URL must be an HTTPS origin without credentials, path, query or fragment.");
}
