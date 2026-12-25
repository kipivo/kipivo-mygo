import { verifyDesktopSession } from "@kipivo/auth/server";
import { userPreferencesUpdate } from "@kipivo/contract/api";
import type { Database } from "@kipivo/db";
import { getUserPreferences, updateUserPreferences } from "@kipivo/db/preferences";
import { Hono } from "hono";

const maxDesktopPreferencesBytes = 16 * 1024;

async function readDesktopSession(db: Database, headers: Headers) {
  if (headers.has("cookie")) return null;
  return verifyDesktopSession(db, headers.get("authorization"));
}

export function createDesktopRoutes(db: Database) {
  const routes = new Hono();

  routes.get("/preferences", async (c) => {
    const session = await readDesktopSession(db, c.req.raw.headers);
    if (!session) {
      return c.json({ code: "INVALID_DESKTOP_SESSION" }, 401);
    }
    return c.json(await getUserPreferences(db, session.userId));
  });

  routes.post("/preferences", async (c) => {
    const session = await readDesktopSession(db, c.req.raw.headers);
    if (!session) {
      return c.json({ code: "INVALID_DESKTOP_SESSION" }, 401);
    }
    const raw = await c.req.text();
    if (Buffer.byteLength(raw) > maxDesktopPreferencesBytes) {
      return c.json({ error: "PAYLOAD_TOO_LARGE" }, 413);
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ error: "INVALID_PREFERENCES" }, 400);
    }
    const parsed = userPreferencesUpdate.safeParse(body);
    if (!parsed.success) {
      return c.json({ error: "INVALID_PREFERENCES" }, 400);
    }
    return c.json(await updateUserPreferences(db, session.userId, parsed.data));
  });

  return routes;
}
