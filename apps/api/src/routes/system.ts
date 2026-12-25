import { Hono } from "hono";
import { generateOpenApiSpec } from "../openapi.js";

export function createSystemRoutes(baseURL: string) {
  const routes = new Hono();
  let cachedSpec: Promise<Awaited<ReturnType<typeof generateOpenApiSpec>>> | undefined;

  routes.get("/health", (c) => c.json({ ok: true }));
  routes.get("/openapi.json", async (c) => {
    cachedSpec ??= generateOpenApiSpec(baseURL);
    return c.json(await cachedSpec);
  });

  return routes;
}
