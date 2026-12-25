import { z } from "zod";

export const socialProvider = z.enum(["github", "google"]);
export const localePreference = z.enum(["system", "en", "zh-CN"]);
export const themePreference = z.enum(["system", "light", "dark"]);
export const sendKeyPreference = z.enum(["enter", "modEnter"]);

function hasControlChars(value: string) {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if ((code < 0x20 && code !== 0x09 && code !== 0x0a && code !== 0x0d) || code === 0x7f) {
      return true;
    }
  }
  return false;
}

export const userPreferences = z.object({
  locale: localePreference,
  theme: themePreference,
  sendKey: sendKeyPreference,
  expandTools: z.boolean(),
  terminalFontSize: z.number().int().min(10).max(24),
  customInstructions: z.string().max(4000),
  updatedAt: z.string(),
});

export const userPreferencesUpdate = z.object({
  locale: localePreference.optional(),
  theme: themePreference.optional(),
  sendKey: sendKeyPreference.optional(),
  expandTools: z.boolean().optional(),
  terminalFontSize: z.number().int().min(10).max(24).optional(),
  customInstructions: z
    .string()
    .max(4000)
    .refine((value) => !hasControlChars(value))
    .optional(),
});

export const authCapabilities = z.object({
  providers: z.array(socialProvider),
  email: z.boolean(),
});

export const viewer = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  emailVerified: z.boolean(),
  hasPassword: z.boolean(),
  createdAt: z.string(),
});

export const activeSession = z.object({
  id: z.string(),
  createdAt: z.string(),
  expiresAt: z.string(),
  ipAddress: z.string().nullable(),
  userAgent: z.string().nullable(),
  current: z.boolean(),
});

export const relayTicket = z.object({
  url: z.string(),
  ticket: z.string(),
  expiresAt: z.string(),
});

export type SocialProvider = z.infer<typeof socialProvider>;
export type LocalePreference = z.infer<typeof localePreference>;
export type ThemePreference = z.infer<typeof themePreference>;
export type SendKeyPreference = z.infer<typeof sendKeyPreference>;
export type UserPreferences = z.infer<typeof userPreferences>;
export type UserPreferencesUpdate = z.infer<typeof userPreferencesUpdate>;
export type AuthCapabilities = z.infer<typeof authCapabilities>;
export type Viewer = z.infer<typeof viewer>;
export type ActiveSession = z.infer<typeof activeSession>;
export type RelayTicket = z.infer<typeof relayTicket>;
