import { authClient } from "@kipivo/auth/client";
import type {
  ActiveSession,
  AuthCapabilities,
  UserPreferences,
  Viewer,
} from "@kipivo/contract/api";
import { type AccountError, useTranslations } from "@kipivo/i18n/web";
import { Avatar, Badge, Dialog, SegmentedControl, Spinner } from "@kipivo/ui";
import { useState } from "react";
import { DeleteAccountSection } from "../account/delete-account-section.js";
import { LinkedAccountsSection, type LinkedAccount } from "../account/linked-accounts-section.js";
import { PasswordSection } from "../account/password-section.js";
import { PreferencesSection } from "../account/preferences-section.js";
import { ProfileSection } from "../account/profile-section.js";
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
              className="inline-flex h-9 cursor-pointer items-center justify-center gap-2 rounded-xl border border-line bg-canvas px-4 text-sm font-medium text-ink transition-colors hover:border-destructive/40 hover:bg-destructive/8 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-wait disabled:opacity-50"
              disabled={signingOut}
              aria-busy={signingOut || undefined}
              onClick={() => void signOut()}
            >
              {signingOut && <Spinner size={14} />}
              <span>{t("signOut")}</span>
            </button>
          </div>
        </div>
      }
    >
      {/* Compact identity strip */}
      <div className="flex flex-wrap items-center gap-3 border-y border-line py-3.5">
        <Avatar
          name={viewer.name || viewer.email}
          size={40}
          status={viewer.emailVerified ? undefined : "away"}
        />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold text-ink">{viewer.name}</p>
          <p className="truncate text-xs text-secondary">{viewer.email}</p>
        </div>
        <Badge
          tone={viewer.emailVerified ? "success" : "warning"}
          size="md"
          dot
          className="rounded-full"
        >
          {viewer.emailVerified ? t("auth.emailVerified") : t("auth.emailUnverified")}
        </Badge>
      </div>

      {/* Segmented tab navigation */}
      <SegmentedControl
        kind="tabs"
        size="sm"
        fullWidth
        aria-label={t("console.dialogTitle")}
        value={tab}
        onChange={onTabChange}
        options={accountTabs.map((item) => ({
          value: item,
          label: tabLabels[item],
          controls: `account-panel-${item}`,
        }))}
        className="mt-4 w-full"
      />

      {/* Active panel */}
      <div id={`account-panel-${tab}`} role="tabpanel" aria-label={tabLabels[tab]} className="mt-5">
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
