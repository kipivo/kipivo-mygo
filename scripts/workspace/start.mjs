import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { loadEnvFile } from "node:process";

export async function runStartService(name) {
  if (name !== "web" && name !== "api" && name !== "docs") {
    throw new Error("Expected web, api or docs");
  }
  const file = resolve(import.meta.dirname, "../../.env");
  if (existsSync(file)) loadEnvFile(file);

  const { env } = process;
  env.NODE_ENV = "production";
  env.NITRO_HOST ??= env.HOST ?? "127.0.0.1";
  env.NITRO_PORT ??=
    env.PORT ??
    (name === "api"
      ? (env.API_PORT ?? "3101")
      : name === "docs"
        ? (env.DOCS_PORT ?? "3200")
        : (env.WEB_PORT ?? "3100"));
  await import(new URL(`../../apps/${name}/.output/server/index.mjs`, import.meta.url));
}

if (import.meta.main) {
  await runStartService(process.argv[2]);
}
