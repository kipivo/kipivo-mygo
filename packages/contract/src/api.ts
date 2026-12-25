import type { RouterContractClient } from "@orpc/contract";
import { accountContract } from "./routes/account.js";
import { preferencesContract } from "./routes/preferences.js";
import { relayContract } from "./routes/relay.js";
import { sessionsContract } from "./routes/sessions.js";
import { authCapabilitiesContract, meContract } from "./routes/viewer.js";

export {
  localePreference,
  sendKeyPreference,
  socialProvider,
  themePreference,
  userPreferences,
  userPreferencesUpdate,
} from "./schemas.js";
export type {
  ActiveSession,
  AuthCapabilities,
  LocalePreference,
  RelayTicket,
  SendKeyPreference,
  SocialProvider,
  ThemePreference,
  UserPreferences,
  UserPreferencesUpdate,
  Viewer,
} from "./schemas.js";

export const contract = {
  authCapabilities: authCapabilitiesContract,
  me: meContract,
  preferences: preferencesContract,
  sessions: sessionsContract,
  account: accountContract,
  relay: relayContract,
};

export type ApiClient = RouterContractClient<typeof contract>;
