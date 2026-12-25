import type { createAuth } from "@kipivo/auth/server";
import type { AuthCapabilities } from "@kipivo/contract/api";
import type { Database } from "@kipivo/db";
import { OpenAPIHandler } from "@orpc/openapi/fetch";
import { RPCHandler } from "@orpc/server/fetch";
import { Hono, type Context } from "hono";
import type { RelayConfig } from "../env.js";
import { apiErrorStatuses } from "../openapi.js";
import { router, type RpcContext } from "../rpc.js";

export type OrpcRouteDeps = {
  auth: ReturnType<typeof createAuth>;
  db: Database;
  capabilities: AuthCapabilities;
  relay?: RelayConfig;
};

type FetchOrpcHandler = {
  handle(
    request: Request,
    options: { prefix: `/${string}`; context: RpcContext },
  ): Promise<{ matched: boolean; response?: Response }>;
};

async function dispatchOrpc(
  c: Context,
  handler: FetchOrpcHandler,
  prefix: `/${string}`,
  deps: OrpcRouteDeps,
) {
  const setCookies: string[] = [];
  const { matched, response } = await handler.handle(c.req.raw, {
    prefix,
    context: {
      ...deps,
      headers: c.req.raw.headers,
      setCookies,
    },
  });
  if (!matched || !response) return c.notFound();
  for (const cookie of setCookies) response.headers.append("set-cookie", cookie);
  return response;
}

export function createRpcRoutes(deps: OrpcRouteDeps) {
  const routes = new Hono();
  const handler = new RPCHandler(router, { errorStatuses: apiErrorStatuses });
  routes.post("/*", (c) => dispatchOrpc(c, handler, "/api/rpc", deps));
  return routes;
}

export function createOpenApiRoutes(deps: OrpcRouteDeps) {
  const routes = new Hono();
  const handler = new OpenAPIHandler(router, { errorStatuses: apiErrorStatuses });
  routes.on(["GET", "POST", "PUT", "PATCH", "DELETE"], "/*", (c) =>
    dispatchOrpc(c, handler, "/api/v1", deps),
  );
  return routes;
}
