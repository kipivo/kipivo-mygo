import { authClient } from "@kipivo/auth/client";
import type {
  ActiveSession,
  AuthCapabilities,
  UserPreferences,
  Viewer,
} from "@kipivo/contract/api";
import { type AccountError, useTranslations } from "@kipivo/i18n/web";
import { Dialog } from "@kipivo/ui";
import { useState, type KeyboardEvent } from "react";
import { DeleteAccountSection } from "../account/delete-account-section.js";
import { LinkedAccountsSection, type LinkedAccount } from "../account/linked-accounts-section.js";
import { PasswordSection } from "../account/password-section.js";
import { PreferencesSection } from "../account/preferences-section.js";
import { ProfileSection } from "../account/profile-section.js";
import { userInitials } from "../account/session-utils.js";
import { SessionsSection } from "../account/sessions-section.js";

export type AccountTab = "profile" | "preferences" | "security" | "linked" | "sessions";

const accountTabs: readonly AccountTab[] = [
  "profile",
  "preferences",
  "security",
  "linked",
  "sessions",
];

interface AccountDialogProps {
  open: boolean;
  tab: AccountTab;
  viewer: Viewer;
  capabilities: AuthCapabilities;
  accounts: LinkedAccount[];
  sessions: ActiveSession[];
  sessionsLoading: boolean;
  sessionsError: AccountError | null;
  userPreferences: UserPreferences | null;
  preferencesLoading: boolean;
  preferencesError: AccountError | null;
  verifyPending: boolean;
  verifySent: boolean;
  onOpenChange: (open: boolean) => void;
  onTabChange: (tab: AccountTab) => void;
  onRefreshViewer: () => Promise<void>;
  onRefreshAccounts: () => Promise<void>;
  onRefreshSessions: () => Promise<void>;
  onPreferencesUpdated: (next: UserPreferences) => void;
  onResendVerification: () => Promise<void>;
  onSignedOut: (warning?: "signOutLocalOnly") => void;
}

export function AccountDialog({
  open,
  tab,
  viewer,
  capabilities,
  accounts,
  sessions,
  sessionsLoading,
  sessionsError,
  userPreferences,
  preferencesLoading,
  preferencesError,
  verifyPending,
  verifySent,
  onOpenChange,
  onTabChange,
  onRefreshViewer,
  onRefreshAccounts,
  onRefreshSessions,
  onPreferencesUpdated,
  onResendVerification,
  onSignedOut,
}: AccountDialogProps) {
  const t = useTranslations("common");
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<AccountError | null>(null);

  async function signOut() {
    setSigningOut(true);
    setSignOutError(null);
    try {
      const result = await authClient.signOut();
      if (result.error?.code === "SESSION_REVOCATION_FAILED") onSignedOut("signOutLocalOnly");
      else if (result.data?.success !== true) setSignOutError("signOut");
      else onSignedOut();
    } catch {
      setSignOutError("unavailable");
    } finally {
      setSigningOut(false);
    }
  }

  function handleTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const nextIndex =
      event.key === "ArrowRight"
        ? (index + 1) % accountTabs.length
        : (index - 1 + accountTabs.length) % accountTabs.length;
    const nextTab = accountTabs[nextIndex];
    if (nextTab) onTabChange(nextTab);
  }

  const tabLabels: Record<AccountTab, string> = {
    profile: t("console.tabProfile"),
    preferences: t("console.tabPreferences"),
    security: t("console.tabSecurity"),
    linked: t("console.tabLinked"),
    sessions: t("console.tabSessions"),
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setSignOutError(null);
        onOpenChange(next);
      }}
      title={t("console.dialogTitle")}
      description={t("console.dialogDescription")}
      closeLabel={t("console.dialogClose")}
      width="min(36rem, calc(100vw - 1.5rem))"
      className="rounded-2xl border border-line bg-surface p-5 text-ink shadow-[0_24px_72px_-24px_rgba(15,17,21,0.34)] sm:p-6 dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_28px_80px_-20px_rgba(0,0,0,0.88)]"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
          <div className="min-w-0 flex-1">
            {signOutError && (
              <p role="alert" className="text-xs text-destructive">
                {t(`error.${signOutError}`)}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-ghost-sm h-9 px-3.5 text-sm"
              onClick={() => onOpenChange(false)}
            >
              {t("console.dialogClose")}
            </button>
            <button
              type="button"
              className="inline-flex h-9 cursor-pointer items-center justify-center rounded-xl border border-line bg-canvas px-4 text-sm font-medium text-ink transition-colors hover:border-destructive/40 hover:bg-destructive/8 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-wait disabled:opacity-50"
              disabled={signingOut}
              onClick={() => void signOut()}
            >
              {t("signOut")}
            </button>
          </div>
        </div>
      }
    >
      {/* Compact identity strip */}
      <div className="flex flex-wrap items-center gap-3 border-y border-line py-3.5">
        <span
          aria-hidden="true"
          className="grid size-10 shrink-0 place-items-center rounded-full border border-line bg-canvas text-xs font-semibold tracking-tight text-ink"
        >
          {userInitials(viewer.name, viewer.email)}
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{viewer.name}</p>
          <p className="truncate text-xs text-secondary">{viewer.email}</p>
        </div>
        <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-line bg-canvas px-2.5 py-1 text-xs font-medium text-secondary">
          <span
            className={`size-1.5 rounded-full ${viewer.emailVerified ? "bg-emerald-500" : "bg-amber-500"}`}
            aria-hidden="true"
          />
          {viewer.emailVerified ? t("auth.emailVerified") : t("auth.emailUnverified")}
        </span>
      </div>

      {/* Segmented tab navigation */}
      <div
        role="tablist"
        aria-label={t("console.dialogTitle")}
        className="mt-4 flex flex-wrap gap-1 rounded-xl border border-line bg-canvas p-1 sm:grid sm:grid-cols-5"
      >
        {accountTabs.map((item, index) => {
          const active = tab === item;
          return (
            <button
              key={item}
              id={`account-tab-${item}`}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`account-panel-${item}`}
              tabIndex={active ? 0 : -1}
              onKeyDown={(event) => handleTabKeyDown(event, index)}
              onClick={() => onTabChange(item)}
              className={`min-h-8.5 flex-1 cursor-pointer rounded-lg px-2 py-1.5 text-center text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:text-[13px] ${
                active ? "bg-surface text-ink shadow-picker" : "text-secondary hover:text-ink"
              }`}
            >
              {tabLabels[item]}
            </button>
          );
        })}
      </div>

      {/* Active panel */}
      <div
        id={`account-panel-${tab}`}
        role="tabpanel"
        aria-labelledby={`account-tab-${tab}`}
        className="mt-5"
      >
        {tab === "profile" && (
          <div className="grid gap-4">
            <ProfileSection
              embedded
              initialName={viewer.name}
              createdAt={viewer.createdAt}
              onSaved={onRefreshViewer}
            />
            {!viewer.emailVerified && capabilities.email && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4 text-sm">
                <span className="text-secondary">{t("auth.emailUnverified")}</span>
                <button
                  type="button"
                  className="cursor-pointer font-medium text-ink underline underline-offset-4 disabled:opacity-50"
                  disabled={verifyPending}
                  onClick={() => void onResendVerification()}
                >
                  {t("auth.resendVerification")}
                </button>
                {verifySent && (
                  <p role="status" className="w-full text-xs text-secondary">
                    {t("auth.verificationSent")}
                  </p>
                )}
              </div>
            )}
          </div>
        )}

        {tab === "preferences" && (
          <PreferencesSection
            preferences={userPreferences}
            loading={preferencesLoading}
            loadError={preferencesError}
            onUpdated={onPreferencesUpdated}
          />
        )}

        {tab === "security" && (
          <div className="grid gap-5">
            <PasswordSection
              embedded
              hasPassword={viewer.hasPassword}
              onPasswordSet={() =>
                Promise.all([onRefreshViewer(), onRefreshAccounts()]).then(() => undefined)
              }
              onSessionsRevoked={onRefreshSessions}
            />
            <DeleteAccountSection
              email={viewer.email}
              hasPassword={viewer.hasPassword}
              onDeleted={() => onSignedOut()}
            />
          </div>
        )}

        {tab === "linked" && (
          <LinkedAccountsSection
            embedded
            accounts={accounts}
            providers={capabilities.providers}
            onUnlinked={() =>
              Promise.all([onRefreshAccounts(), onRefreshViewer()]).then(() => undefined)
            }
          />
        )}

        {tab === "sessions" && (
          <SessionsSection
            embedded
            sessions={sessions}
            loading={sessionsLoading}
            loadError={sessionsError}
            onRefresh={onRefreshSessions}
            onSignedOut={onSignedOut}
          />
        )}
      </div>
    </Dialog>
  );
}
