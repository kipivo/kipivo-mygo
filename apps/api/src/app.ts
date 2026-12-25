import { BlockList } from "node:net";
import { clientIp, clientIpHeader } from "@kipivo/auth/proxy";
import { configuredSocialProviders, createAuth, type AuthSettings } from "@kipivo/auth/server";
import type { Database } from "@kipivo/db";
import { Hono } from "hono";
import { checkOrigin } from "./desktop.js";
import type { RelayConfig } from "./env.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createDesktopRoutes } from "./routes/desktop.js";
import { createOpenApiRoutes, createRpcRoutes } from "./routes/orpc.js";
import { createSystemRoutes } from "./routes/system.js";

export function createApi(
  db: Database,
  settings: AuthSettings & { trustedPeers?: BlockList; relay?: RelayConfig },
) {
  const auth = createAuth(db, settings);
  const capabilities = {
    providers: configuredSocialProviders(settings.socialProviders),
    email: Boolean(settings.sendEmail),
  };
  const peers = settings.trustedPeers ?? new BlockList();
  const orpcDeps = { auth, db, capabilities, relay: settings.relay };
  const app = new Hono();

  app.use("/api/*", checkOrigin(settings.baseURL), async (c, next) => {
    const ip = clientIp(c.req.raw, peers);
    const headers = c.req.raw.headers;
    if (ip) headers.set(clientIpHeader, ip);
    else headers.delete(clientIpHeader);
    await next();
    c.header("Cache-Control", "no-store");
  });

  app.route("/api", createSystemRoutes(settings.baseURL));
  app.route("/api/auth", createAuthRoutes(auth));
  app.route("/api/desktop", createDesktopRoutes(db));
  app.route("/api/rpc", createRpcRoutes(orpcDeps));
  app.route("/api/v1", createOpenApiRoutes(orpcDeps));

  return app.fetch;
}
