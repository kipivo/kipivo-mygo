import { verifyDesktopSession } from "@kipivo/auth/server";
import { providerCredentialSet, userPreferencesUpdate, webSearchInput } from "@kipivo/contract/api";
import type { Database } from "@kipivo/db";
import {
  listProviderCredentials,
  ProviderCredentialInputError,
  removeProviderCredential,
  setProviderCredential,
} from "@kipivo/db/credentials";
import { getUserPreferences, updateUserPreferences } from "@kipivo/db/preferences";
import { searchDeepSeek, WebSearchError } from "@kipivo/rpc/server";
import { Hono } from "hono";

const maxDesktopPreferencesBytes = 16 * 1024;
const maxDesktopSearchBytes = 16 * 1024;
const webSearchCredentialInput = providerCredentialSet.pick({ key: true });

function webSearchCredentialView(credentials: Awaited<ReturnType<typeof listProviderCredentials>>) {
  const credential = credentials.find(
    (item) => item.provider === "deepseek" && item.purpose === "web-search",
  );
  return credential
    ? {
        configured: true as const,
        keyHint: credential.keyHint,
        createdAt: credential.createdAt,
        updatedAt: credential.updatedAt,
        lastUsedAt: credential.lastUsedAt,
      }
    : { configured: false as const };
}

async function readDesktopSession(db: Database, headers: Headers) {
  if (headers.has("cookie")) return null;
  return verifyDesktopSession(db, headers.get("authorization"));
}

export function createDesktopRoutes(db: Database, credentialEncryptionKey?: string) {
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

  routes.post("/web-search", async (c) => {
    const session = await readDesktopSession(db, c.req.raw.headers);
    if (!session) return c.json({ code: "INVALID_DESKTOP_SESSION" }, 401);
    if (!credentialEncryptionKey) return c.json({ code: "CREDENTIALS_UNAVAILABLE" }, 503);
    const raw = await c.req.text();
    if (Buffer.byteLength(raw) > maxDesktopSearchBytes) {
      return c.json({ code: "PAYLOAD_TOO_LARGE" }, 413);
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch {
      return c.json({ code: "INVALID_SEARCH" }, 400);
    }
    const parsed = webSearchInput.safeParse(body);
    if (!parsed.success) return c.json({ code: "INVALID_SEARCH" }, 400);
    try {
      return c.json(
        await searchDeepSeek(parsed.data, {
          db,
          userId: session.userId,
          credentialEncryptionKey,
        }),
      );
    } catch (error) {
      if (error instanceof WebSearchError) {
        if (error.code === "NOT_CONFIGURED") return c.json({ code: error.code }, 409);
        if (error.code === "RATE_LIMITED") return c.json({ code: error.code }, 429);
      }
      return c.json({ code: "SEARCH_UNAVAILABLE" }, 503);
    }
  });

  routes.get("/web-search/credential", async (c) => {
    const session = await readDesktopSession(db, c.req.raw.headers);
    if (!session) return c.json({ code: "INVALID_DESKTOP_SESSION" }, 401);
    if (!credentialEncryptionKey) return c.json({ code: "CREDENTIALS_UNAVAILABLE" }, 503);
    return c.json(webSearchCredentialView(await listProviderCredentials(db, session.userId)));
  });

  routes.post("/web-search/credential", async (c) => {
    const session = await readDesktopSession(db, c.req.raw.headers);
    if (!session) return c.json({ code: "INVALID_DESKTOP_SESSION" }, 401);
    if (!credentialEncryptionKey) return c.json({ code: "CREDENTIALS_UNAVAILABLE" }, 503);
    const raw = await c.req.text();
    if (Buffer.byteLength(raw) > maxDesktopSearchBytes) {
      return c.json({ code: "PAYLOAD_TOO_LARGE" }, 413);
    }
    let body: unknown;
    try {
      body = JSON.parse(raw);
    } catch (error) {
      if (error instanceof ProviderCredentialInputError) {
        return c.json({ code: "INVALID_CREDENTIAL" }, 400);
      }
      return c.json({ code: "CREDENTIALS_UNAVAILABLE" }, 503);
    }
    const parsed = webSearchCredentialInput.safeParse(body);
    if (!parsed.success) return c.json({ code: "INVALID_CREDENTIAL" }, 400);
    try {
      const credential = await setProviderCredential(db, {
        userId: session.userId,
        provider: "deepseek",
        purpose: "web-search",
        secret: parsed.data.key,
        encryptionKey: credentialEncryptionKey,
      });
      return c.json({
        configured: true as const,
        keyHint: credential.keyHint,
        createdAt: credential.createdAt,
        updatedAt: credential.updatedAt,
        lastUsedAt: credential.lastUsedAt,
      });
    } catch {
      return c.json({ code: "INVALID_CREDENTIAL" }, 400);
    }
  });

  routes.delete("/web-search/credential", async (c) => {
    const session = await readDesktopSession(db, c.req.raw.headers);
    if (!session) return c.json({ code: "INVALID_DESKTOP_SESSION" }, 401);
    if (!credentialEncryptionKey) return c.json({ code: "CREDENTIALS_UNAVAILABLE" }, 503);
    await removeProviderCredential(db, {
      userId: session.userId,
      provider: "deepseek",
      purpose: "web-search",
    });
    return c.json({ configured: false as const });
  });

  return routes;
}
