import type {
  ActiveSession,
  AuthCapabilities,
  UserPreferences,
  Viewer,
} from "@kipivo/contract/api";
import { type AccountError, useTranslations } from "@kipivo/i18n/web";
import { Badge, Skeleton } from "@kipivo/ui";
import { Link } from "@tanstack/react-router";
import { isDesktopSession } from "../account/session-utils.js";
import type { AccountTab } from "./account-dialog.js";
import { ConsoleDeviceCard } from "./console-device-card.js";
import { ConsoleSessionsPanel } from "./console-sessions-panel.js";

interface ConsoleOverviewProps {
  viewer: Viewer;
  capabilities: AuthCapabilities;
  accountsCount: number;
  sessions: ActiveSession[];
  sessionsLoading: boolean;
  sessionsError: AccountError | null;
  userPreferences: UserPreferences | null;
  verifyPending: boolean;
  onRefreshSessions: () => Promise<void>;
  onResendVerification: () => Promise<void>;
  onOpenAccount: (tab: AccountTab) => void;
  onSignedOut: (warning?: "signOutLocalOnly") => void;
}

export function ConsoleOverview({
  viewer,
  capabilities,
  accountsCount,
  sessions,
  sessionsLoading,
  sessionsError,
  userPreferences,
  verifyPending,
  onRefreshSessions,
  onResendVerification,
  onOpenAccount,
  onSignedOut,
}: ConsoleOverviewProps) {
  const t = useTranslations("common");
  const desktopCount = sessions.filter((item) => isDesktopSession(item.userAgent)).length;

  return (
    <>
      {/* Header band */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl leading-tight font-semibold tracking-[-0.03em] text-ink wrap-anywhere sm:text-[1.75rem]">
            {t("welcome", { name: viewer.name })}
          </h1>
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-secondary">
            <span className="wrap-anywhere">{viewer.email}</span>
            <Badge
              tone={viewer.emailVerified ? "success" : "warning"}
              size="md"
              dot
              className="rounded-full"
            >
              {viewer.emailVerified ? t("auth.emailVerified") : t("auth.emailUnverified")}
            </Badge>
            {!viewer.emailVerified && capabilities.email && (
              <button
                type="button"
                className="cursor-pointer text-xs font-medium text-ink underline underline-offset-4 disabled:opacity-50"
                disabled={verifyPending}
                onClick={() => void onResendVerification()}
              >
                {t("auth.resendVerification")}
              </button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link to="/device" className="btn-primary min-h-9.5 px-4 py-1.5 text-xs sm:text-[13px]">
            {t("console.connectDesktop")}
          </Link>
        </div>
      </div>

      {/* Key metrics strip */}
      <section className="web-card mt-6 grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="px-5 py-4 sm:px-6">
          <p className="text-xs font-medium text-secondary">{t("console.metricDesktop")}</p>
          <div className="mt-1 flex h-8 items-center font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {sessionsLoading ? <Skeleton width={32} height={24} radius={6} /> : desktopCount}
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            {t("console.metricDesktopSub", { count: desktopCount })}
          </p>
        </div>
        <div className="px-5 py-4 sm:px-6">
          <p className="text-xs font-medium text-secondary">{t("console.metricSessions")}</p>
          <div className="mt-1 flex h-8 items-center font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {sessionsLoading ? <Skeleton width={32} height={24} radius={6} /> : sessions.length}
          </div>
          <p className="mt-0.5 text-xs text-secondary">{t("console.metricSessionsSub")}</p>
        </div>
        <div className="px-5 py-4 sm:px-6">
          <p className="text-xs font-medium text-secondary">{t("console.metricAuth")}</p>
          <div className="mt-1 flex h-8 items-center font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
            {accountsCount}
          </div>
          <p className="mt-0.5 text-xs text-secondary">
            {viewer.hasPassword
              ? t("console.metricAuthPasswordSet")
              : t("console.metricAuthNoPassword")}
          </p>
        </div>
      </section>

      {/* Primary two-column workspace */}
      <div className="mt-6 grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <ConsoleSessionsPanel
          sessions={sessions}
          loading={sessionsLoading}
          loadError={sessionsError}
          onRefresh={onRefreshSessions}
          onSignedOut={onSignedOut}
        />

        {/* Secondary rail */}
        <aside className="grid min-w-0 gap-6">
          <ConsoleDeviceCard />

          {/* Account & security summary linking into AccountDialog */}
          <section className="web-card p-5">
            <h2 className="text-sm font-semibold tracking-[-0.015em] text-ink">
              {t("console.securityPanelTitle")}
            </h2>
            <dl className="mt-3 divide-y divide-line text-sm">
              <div className="flex items-center justify-between gap-3 py-3 first:pt-1">
                <div className="min-w-0">
                  <dt className="text-xs text-secondary">{t("console.securityProfile")}</dt>
                  <dd className="mt-0.5 truncate font-medium text-ink">{viewer.name}</dd>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAccount("profile")}
                  className="btn-ghost-sm shrink-0 text-ink"
                >
                  {t("console.actionEdit")}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <dt className="text-xs text-secondary">{t("console.securityPreferences")}</dt>
                  <dd className="mt-0.5 font-medium text-ink">
                    {userPreferences?.updatedAt
                      ? t("console.securityPreferencesSynced")
                      : t("console.securityPreferencesDefault")}
                  </dd>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAccount("preferences")}
                  className="btn-ghost-sm shrink-0 text-ink"
                >
                  {t("console.actionManage")}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <dt className="text-xs text-secondary">{t("console.securityPassword")}</dt>
                  <dd className="mt-0.5 font-medium text-ink">
                    {viewer.hasPassword
                      ? t("console.securityPasswordSet")
                      : t("console.securityPasswordUnset")}
                  </dd>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAccount("security")}
                  className="btn-ghost-sm shrink-0 text-ink"
                >
                  {viewer.hasPassword ? t("console.actionChange") : t("console.actionSet")}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 py-3 last:pb-1">
                <div className="min-w-0">
                  <dt className="text-xs text-secondary">{t("console.securityLinked")}</dt>
                  <dd className="mt-0.5 font-medium text-ink tabular-nums">
                    {t("console.securityLinkedCount", { count: accountsCount })}
                  </dd>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenAccount("linked")}
                  className="btn-ghost-sm shrink-0 text-ink"
                >
                  {t("console.actionManage")}
                </button>
              </div>
            </dl>
          </section>
        </aside>
      </div>
    </>
  );
}
