import { randomBytes } from "node:crypto";
import { defineConfig } from "@playwright/test";
import isolatedAuth from "./scripts/workspace/isolated-auth.json" with { type: "json" };

const web = "http://127.0.0.1:4310";
const api = "http://127.0.0.1:4311";
const database = process.env.KIPIVO_E2E_DATABASE_URL;
const server = { reuseExistingServer: false, timeout: 120_000 };
const env = {
  // Empty values override both inherited settings and defaults loaded from .env.
  ...isolatedAuth,
  NITRO_HOST: "127.0.0.1",
  WEB_PORT: "4310",
  API_PORT: "4311",
  API_UPSTREAM_URL: api,
  BETTER_AUTH_URL: web,
  BETTER_AUTH_SECRET: "",
  KIPIVO_CREDENTIALS_KEY: "",
};

export default defineConfig({
  testDir: "./tests",
  forbidOnly: !!process.env.CI,
  workers: 2,
  use: { baseURL: web, channel: process.env.PLAYWRIGHT_CHANNEL },
  expect: { timeout: 10_000 },
  projects: [{ name: "web", testMatch: "web.spec.ts" }],
  webServer: [
    {
      ...server,
      env: {
        ...env,
        NITRO_PORT: env.API_PORT,
        DATABASE_URL: database ?? "",
        BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
        KIPIVO_CREDENTIALS_KEY: randomBytes(32).toString("base64url"),
      },
      command: database ? "bun run start:api" : "bun run dev:api",
      url: api + "/api/health",
    },
    {
      ...server,
      env: { ...env, NITRO_PORT: env.WEB_PORT },
      command: database ? "bun run start:web" : "bun run --filter web dev",
      url: web,
    },
  ],
});
