import { authClient } from "@kipivo/auth/client";
import type {
  ActiveSession,
  AuthCapabilities,
  UserPreferences,
  Viewer,
} from "@kipivo/contract/api";
import { type AccountError, useLocale, useTranslations } from "@kipivo/i18n/web";
import {
  Avatar,
  Badge,
  SettingsGroup,
  SettingsItemRow,
  SettingsModal,
  Spinner,
  type SettingsNavItem,
} from "@kipivo/ui";
import { useState } from "react";
import { DeleteAccountSection } from "../account/delete-account-section.js";
import { LinkedAccountsSection, type LinkedAccount } from "../account/linked-accounts-section.js";
import { PasswordSection } from "../account/password-section.js";
import { PreferencesSection } from "../account/preferences-section.js";
import { ProfileSection } from "../account/profile-section.js";
import { formatSessionDate } from "../account/session-utils.js";
import { SessionsSection } from "../account/sessions-section.js";

export type AccountTab = "profile" | "preferences" | "security" | "linked" | "sessions";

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
  const { locale } = useLocale();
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

  const navItems: readonly SettingsNavItem<AccountTab>[] = [
    {
      id: "profile",
      group: t("console.groupAccount"),
      label: t("console.tabProfile"),
      keywords: ["name", "email", "avatar", "profile", "姓名", "邮箱", "头像", "资料"],
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="9" />
          <circle cx="12" cy="9.5" r="3" />
          <path d="M6.8 18.2a6 6 0 0 1 10.4 0" />
        </svg>
      ),
    },
    {
      id: "preferences",
      group: t("console.groupAccount"),
      label: t("console.tabPreferences"),
      keywords: [
        "theme",
        "language",
        "shortcut",
        "terminal",
        "instructions",
        "主题",
        "语言",
        "快捷键",
        "终端",
        "提示词",
      ],
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M4 7h10M18 7h2M14 5v4M4 17h4M12 17h8M8 15v4" />
        </svg>
      ),
    },
    {
      id: "security",
      group: t("console.groupAccount"),
      label: t("console.tabSecurity"),
      keywords: ["password", "delete", "security", "密码", "注销", "安全"],
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M12 3 5 6v5c0 4.5 3 8.4 7 10 4-1.6 7-5.5 7-10V6l-7-3Z" />
          <path d="m9.5 12 1.8 1.8 3.4-3.6" />
        </svg>
      ),
    },
    {
      id: "linked",
      group: t("console.groupAccess"),
      label: t("console.tabLinked"),
      keywords: ["oauth", "github", "google", "connected", "关联", "第三方"],
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M10 13a5 5 0 0 0 7.07 0l2.12-2.12a5 5 0 0 0-7.07-7.07L10.7 5.2" />
          <path d="M14 11a5 5 0 0 0-7.07 0L4.8 13.12a5 5 0 0 0 7.07 7.07l1.41-1.41" />
        </svg>
      ),
    },
    {
      id: "sessions",
      group: t("console.groupAccess"),
      label: t("console.tabSessions"),
      keywords: ["device", "desktop", "browser", "revoke", "session", "设备", "会话", "下线"],
      badge:
        !sessionsLoading && sessions.length > 0 ? (
          <span className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[11px] text-secondary tabular-nums">
            {sessions.length}
          </span>
        ) : undefined,
      icon: (
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <rect x="3" y="4" width="18" height="12" rx="2" />
          <path d="M8 20h8M12 16v4" />
        </svg>
      ),
    },
  ];

  return (
    <SettingsModal
      open={open}
      onOpenChange={(next) => {
        if (!next) setSignOutError(null);
        onOpenChange(next);
      }}
      title={t("console.dialogTitle")}
      closeLabel={t("console.dialogClose")}
      searchPlaceholder={t("console.searchSettings")}
      emptySearchText={t("console.searchNoResults")}
      items={navItems}
      activeId={tab}
      onSelect={onTabChange}
    >
      {tab === "profile" && (
        <SettingsGroup title={t("console.sectionDetails")}>
          <SettingsItemRow label={t("console.avatarLabel")}>
            <Avatar
              name={viewer.name || viewer.email}
              size={32}
              status={viewer.emailVerified ? undefined : "away"}
            />
          </SettingsItemRow>

          <ProfileSection embedded initialName={viewer.name} onSaved={onRefreshViewer} />

          <SettingsItemRow
            label={t("email")}
            description={
              verifySent
                ? t("auth.verificationSent")
                : !viewer.emailVerified
                  ? t("auth.emailUnverified")
                  : undefined
            }
          >
            <span className="text-[13.5px] text-secondary wrap-anywhere">{viewer.email}</span>
            <Badge
              tone={viewer.emailVerified ? "success" : "warning"}
              size="sm"
              dot
              className="rounded-full"
            >
              {viewer.emailVerified ? t("auth.emailVerified") : t("auth.emailUnverified")}
            </Badge>
            {!viewer.emailVerified && capabilities.email && (
              <button
                type="button"
                disabled={verifyPending}
                onClick={() => void onResendVerification()}
                className="inline-flex h-8 cursor-pointer items-center justify-center rounded-lg border border-line bg-surface px-3 text-xs font-medium text-ink transition-colors hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
              >
                {t("auth.resendVerification")}
              </button>
            )}
          </SettingsItemRow>

          {viewer.createdAt && (
            <SettingsItemRow label={t("account.profileHeading")}>
              <span className="text-xs text-secondary tabular-nums">
                {t("account.memberSince", { date: formatSessionDate(viewer.createdAt, locale) })}
              </span>
            </SettingsItemRow>
          )}
        </SettingsGroup>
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
        <>
          <SettingsGroup title={t("account.passwordHeading")}>
            <div className="p-4">
              <PasswordSection
                embedded
                hasPassword={viewer.hasPassword}
                onPasswordSet={() =>
                  Promise.all([onRefreshViewer(), onRefreshAccounts()]).then(() => undefined)
                }
                onSessionsRevoked={onRefreshSessions}
              />
            </div>
          </SettingsGroup>

          <SettingsGroup title={t("console.sectionDanger")}>
            <div className="px-4 py-3.5">
              <DeleteAccountSection
                embedded
                email={viewer.email}
                hasPassword={viewer.hasPassword}
                onDeleted={() => onSignedOut()}
              />
            </div>
          </SettingsGroup>
        </>
      )}

      {tab === "linked" && (
        <SettingsGroup title={t("account.linkedHeading")}>
          <LinkedAccountsSection
            embedded
            accounts={accounts}
            providers={capabilities.providers}
            onUnlinked={() =>
              Promise.all([onRefreshAccounts(), onRefreshViewer()]).then(() => undefined)
            }
          />
        </SettingsGroup>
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

      <SettingsGroup title={t("console.sectionSystem")}>
        <SettingsItemRow
          label={t("console.signedInAs", { name: viewer.email })}
          description={signOutError ? t(`error.${signOutError}`) : undefined}
        >
          {signOutError && (
            <span role="alert" className="sr-only">
              {t(`error.${signOutError}`)}
            </span>
          )}
          <button
            type="button"
            disabled={signingOut}
            aria-busy={signingOut || undefined}
            onClick={() => void signOut()}
            className="inline-flex h-8.5 cursor-pointer items-center justify-center gap-2 rounded-lg border border-line bg-surface px-3.5 text-[13px] font-medium text-ink transition-colors hover:border-destructive/40 hover:bg-destructive/8 hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-wait disabled:opacity-50"
          >
            {signingOut && <Spinner size={13} />}
            <span>{t("signOut")}</span>
          </button>
        </SettingsItemRow>
      </SettingsGroup>
    </SettingsModal>
  );
}
