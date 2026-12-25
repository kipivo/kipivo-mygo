import { accountProcedures } from "./rpc/account.js";
import { api, type RpcContext } from "./rpc/base.js";
import { preferencesProcedures } from "./rpc/preferences.js";
import { relayProcedures } from "./rpc/relay.js";
import { sessionsProcedures } from "./rpc/sessions.js";
import { authCapabilities, me } from "./rpc/viewer.js";

export type { RpcContext };

export const router = api.router({
  authCapabilities,
  me,
  preferences: preferencesProcedures,
  sessions: sessionsProcedures,
  account: accountProcedures,
  relay: relayProcedures,
});
