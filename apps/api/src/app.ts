import { BlockList } from "node:net";
import { clientIp, clientIpHeader } from "@kipivo/auth/proxy";
import { configuredSocialProviders, createAuth, type AuthSettings } from "@kipivo/auth/server";
import type { Database } from "@kipivo/db";
import { createRpcHandlers, restPrefix, rpcPrefix, type RelayConfig } from "@kipivo/rpc/server";
import { Hono } from "hono";
import { checkOrigin } from "./desktop.js";
import { createAuthRoutes } from "./routes/auth.js";
import { createDesktopRoutes } from "./routes/desktop.js";
import { createSystemRoutes } from "./routes/system.js";

export function createApi(
  db: Database,
  settings: AuthSettings & {
    trustedPeers?: BlockList;
    relay?: RelayConfig;
    credentialEncryptionKey?: string;
  },
) {
  const auth = createAuth(db, settings);
  const capabilities = {
    providers: configuredSocialProviders(settings.socialProviders),
    email: Boolean(settings.sendEmail),
  };
  const peers = settings.trustedPeers ?? new BlockList();
  const { rpc, rest } = createRpcHandlers({
    auth,
    db,
    capabilities,
    relay: settings.relay,
    credentialEncryptionKey: settings.credentialEncryptionKey,
  });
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
  app.route("/api/desktop", createDesktopRoutes(db, settings.credentialEncryptionKey));
  app.post(`${rpcPrefix}/*`, async (c) => (await rpc(c.req.raw)) ?? c.notFound());
  app.on(
    ["GET", "POST", "PUT", "PATCH", "DELETE"],
    `${restPrefix}/*`,
    async (c) => (await rest(c.req.raw)) ?? c.notFound(),
  );

  return app.fetch;
}
