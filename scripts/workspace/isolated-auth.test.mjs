import assert from "node:assert/strict";
import { test, vi } from "vitest";
import isolatedAuth from "./isolated-auth.json" with { type: "json" };

for (const production of [false, true]) {
  test(`Playwright isolates ${production ? "built" : "development"} servers from account integrations`, async () => {
    const database = production ? "postgresql://127.0.0.1/disposable" : undefined;
    for (const key of Object.keys(isolatedAuth)) vi.stubEnv(key, "unused");
    vi.stubEnv("KIPIVO_E2E_DATABASE_URL", database);
    vi.stubEnv("BETTER_AUTH_SECRET", "unused");
    vi.stubEnv("KIPIVO_CREDENTIALS_KEY", Buffer.alloc(32).toString("base64url"));
    vi.resetModules();
    const { default: config } = await import("../../playwright.config.js");
    assert.equal(config.webServer.length, 2);
    for (const { env, url } of config.webServer) {
      assert.equal(env.WEB_TRUSTED_PROXY_IPS, "none");
      assert.equal(env.API_TRUSTED_PROXY_IPS, "127.0.0.1,::1");
      const api = url.endsWith("/api/health");
      assert.equal(env.KIPIVO_E2E_DATABASE_URL, "");
      assert.equal(env.DATABASE_URL, api ? (database ?? "") : "");
      assert.equal(Boolean(env.BETTER_AUTH_SECRET), api);
      if (api) {
        const key = env.KIPIVO_CREDENTIALS_KEY;
        assert.ok(key && Buffer.from(key, "base64url").length === 32);
        assert.ok(key !== process.env.KIPIVO_CREDENTIALS_KEY);
        assert.ok(key !== env.BETTER_AUTH_SECRET);
      } else {
        assert.equal(env.KIPIVO_CREDENTIALS_KEY, "");
      }
      for (const key of [
        "GITHUB_CLIENT_ID",
        "GITHUB_CLIENT_SECRET",
        "GOOGLE_CLIENT_ID",
        "GOOGLE_CLIENT_SECRET",
        "RESEND_API_KEY",
        "AUTH_EMAIL_FROM",
        "AUTH_EMAIL_WEBHOOK_URL",
        "AUTH_EMAIL_WEBHOOK_SECRET",
      ]) {
        assert.equal(env[key], "");
      }
    }
  });
}
