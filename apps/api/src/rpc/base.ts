import type { createAuth } from "@kipivo/auth/server";
import { contract, type AuthCapabilities } from "@kipivo/contract/api";
import type { Database } from "@kipivo/db";
import { implement } from "@orpc/server";
import type { RelayConfig } from "../env.js";

export type RpcContext = {
  auth: ReturnType<typeof createAuth>;
  db: Database;
  capabilities: AuthCapabilities;
  relay?: RelayConfig;
  headers: Headers;
  setCookies: string[];
};

export const api = implement(contract).$context<RpcContext>();

export async function readSession(context: RpcContext) {
  const { headers, response } = await context.auth.api.getSession({
    headers: context.headers,
    returnHeaders: true,
  });
  // Forward renewed and expired cookies when the session is read over RPC or REST.
  context.setCookies.push(...headers.getSetCookie());
  return response;
}

export async function requireSession(
  context: RpcContext,
  unauthorized: () => Error,
): Promise<NonNullable<Awaited<ReturnType<typeof readSession>>>> {
  const current = await readSession(context);
  if (!current) throw unauthorized();
  return current;
}
