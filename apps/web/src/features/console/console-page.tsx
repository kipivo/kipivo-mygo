import { authClient } from "@kipivo/auth/client";
import type { ActiveSession, AuthCapabilities, Viewer } from "@kipivo/contract/api";
import { type AccountError, usePreferences, useTranslations } from "@kipivo/i18n/web";
import { Button, KipivoIcon } from "@kipivo/ui";
import { Link, useHydrated, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useState, type SubmitEvent } from "react";
import { WebPreferences } from "../../components/web-preferences.js";
import { api, callbackErrorKey, defaultCapabilities } from "../account/api.js";
import type { LinkedAccount } from "../account/linked-accounts-section.js";
import {
  isDesktopSession,
  isValidDeviceCode,
  normalizeDeviceCode,
  userInitials,
} from "../account/session-utils.js";
import { AccountDialog, type AccountTab } from "./account-dialog.js";
import { ConsoleSessionsPanel } from "./console-sessions-panel.js";
import { ConsoleSidebar, type ConsoleSection } from "./console-sidebar.js";

interface ConsolePageProps {
  callbackError?: string;
  verified?: boolean;
  initialAccountTab?: AccountTab;
  initialSection?: ConsoleSection;
}

export function ConsolePage({
  callbackError,
  verified,
  initialAccountTab,
  initialSection,
}: ConsolePageProps) {
  const hydrated = useHydrated();
  const navigate = useNavigate();
  const t = useTranslations("common");
  const preferences = usePreferences();

  const [viewer, setViewer] = useState<Viewer | null>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [capabilities, setCapabilities] = useState<AuthCapabilities>(defaultCapabilities);
  const [accounts, setAccounts] = useState<LinkedAccount[]>([]);
  const [sessions, setSessions] = useState<ActiveSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(true);
  const [sessionsError, setSessionsError] = useState<AccountError | null>(null);

  const [section, setSection] = useState<ConsoleSection>(initialSection ?? "overview");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(Boolean(initialAccountTab));
  const [accountTab, setAccountTab] = useState<AccountTab>(initialAccountTab ?? "profile");

  const [topError, setTopError] = useState<AccountError | null>(() =>
    callbackErrorKey(callbackError),
  );
  const [verifyPending, setVerifyPending] = useState(false);
  const [verifySent, setVerifySent] = useState(false);

  const [deviceInput, setDeviceInput] = useState("");
  const [deviceError, setDeviceError] = useState(false);

  useEffect(() => {
    setTopError(callbackErrorKey(callbackError));
  }, [callbackError]);

  useEffect(() => {
    if (initialAccountTab) {
      setAccountTab(initialAccountTab);
      setAccountOpen(true);
    }
  }, [initialAccountTab]);

  useEffect(() => {
    if (initialSection) setSection(initialSection);
  }, [initialSection]);

  const loadBootstrap = useCallback(
    async (signal?: AbortSignal) => {
      setLoadFailed(false);
      try {
        const current = await api.me(undefined, { signal });
        if (signal?.aborted) return;
        if (!current) {
          setViewer(null);
          void navigate({ to: "/login", replace: true });
          return;
        }
        setViewer(current);
      } catch {
        if (signal?.aborted) return;
        setLoadFailed(true);
      }
    },
    [navigate],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadBootstrap(controller.signal);
    void api.authCapabilities(undefined, { signal: controller.signal }).then(
      (next) => setCapabilities(next),
      () => {},
    );
    return () => controller.abort();
  }, [loadBootstrap]);

  const loadAccounts = useCallback(async () => {
    try {
      const result = await authClient.listAccounts();
      if (result.data) {
        setAccounts(
          result.data.map((item) => ({
            id: item.id,
            providerId: item.providerId,
            accountId: item.accountId,
          })),
        );
      }
    } catch {
      // Keep the current list if background refresh fails.
    }
  }, []);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError(null);
    try {
      const list = await api.sessions.list();
      setSessions(list);
    } catch {
      setSessionsError("sessionsLoad");
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!viewer) return;
    void loadAccounts();
    void loadSessions();
  }, [viewer, loadAccounts, loadSessions]);

  const handleSignedOut = useCallback(
    (warning?: "signOutLocalOnly") => {
      setAccountOpen(false);
      setMobileMenuOpen(false);
      setViewer(null);
      void navigate({
        to: "/login",
        search: warning ? { warning } : {},
        replace: true,
      });
    },
    [navigate],
  );

  const refreshViewer = useCallback(async () => {
    const current = await api.me();
    if (current) setViewer(current);
    else handleSignedOut();
  }, [handleSignedOut]);

  const resendVerification = useCallback(async () => {
    if (!viewer) return;
    setVerifyPending(true);
    setTopError(null);
    setVerifySent(false);
    try {
      const result = await authClient.sendVerificationEmail({
        email: viewer.email,
        callbackURL: "/console?verified=1",
      });
      if (result.error) {
        setTopError(result.error.status === 429 ? "tooManyAttempts" : "verifySend");
        return;
      }
      setVerifySent(true);
    } catch {
      setTopError("unavailable");
    } finally {
      setVerifyPending(false);
    }
  }, [viewer]);

  function openAccountDialog(tab: AccountTab = "profile") {
    setAccountTab(tab);
    setAccountOpen(true);
  }

  function submitDeviceCode(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    const normalized = normalizeDeviceCode(deviceInput);
    if (!isValidDeviceCode(normalized)) {
      setDeviceError(true);
      return;
    }
    setDeviceError(false);
    void navigate({ to: "/device", search: { user_code: normalized } });
  }

  const desktopCount = sessions.filter((item) => isDesktopSession(item.userAgent)).length;
  const sectionTitles: Record<ConsoleSection, string> = {
    overview: t("console.navOverview"),
    sessions: t("console.navSessions"),
    device: t("console.navAuthorize"),
  };

  const deviceCodeCard = (
    <section className="web-card p-5 sm:p-6">
      <h2 className="text-sm font-semibold tracking-[-0.015em] text-ink">
        {t("console.devicePanelTitle")}
      </h2>
      <p className="mt-1.5 text-xs leading-relaxed text-secondary">
        {t("console.devicePanelBody")}
      </p>
      <form noValidate className="mt-4 grid gap-2.5" onSubmit={submitDeviceCode}>
        <label htmlFor="console-device-code" className="sr-only">
          {t("device.enter")}
        </label>
        <input
          id="console-device-code"
          name="user_code"
          type="text"
          value={deviceInput}
          onChange={(event) => {
            setDeviceInput(event.target.value);
            if (deviceError) setDeviceError(false);
          }}
          placeholder={t("console.deviceCodePlaceholder")}
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={32}
          aria-invalid={deviceError || undefined}
          className="h-10 w-full rounded-xl border border-input bg-canvas px-3.5 font-mono text-sm tracking-[0.14em] text-ink uppercase placeholder:tracking-[0.14em] placeholder:text-secondary/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        {deviceError && (
          <p role="alert" className="text-xs text-destructive">
            {t("device.invalid")}
          </p>
        )}
        <Button type="submit" className="h-9.5 text-sm" matchField>
          {t("device.continue")}
        </Button>
      </form>
      <div className="mt-3 border-t border-line pt-3">
        <Link
          to="/device"
          className="text-xs font-medium text-secondary underline-offset-4 transition-colors hover:text-ink hover:underline"
        >
          {t("console.deviceOpenPage")}
        </Link>
      </div>
    </section>
  );

  return (
    <div className="relative isolate flex min-h-dvh overflow-x-clip bg-canvas text-ink">
      <div
        aria-hidden="true"
        className="web-backdrop-glow pointer-events-none fixed inset-0 -z-10"
      />

      <ConsoleSidebar
        section={section}
        viewer={viewer}
        sessionsCount={sessionsLoading ? null : sessions.length}
        mobileOpen={mobileMenuOpen}
        onSelectSection={setSection}
        onOpenAccount={() => openAccountDialog("profile")}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="sticky top-0 z-20 border-b border-line/70 bg-canvas/85 backdrop-blur-xl">
          <div className="mx-auto flex h-14 w-full max-w-5xl items-center justify-between gap-2 px-4 sm:px-8">
            <div className="flex min-w-0 items-center gap-2">
              <button
                type="button"
                aria-label={t("console.openSidebar")}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen(true)}
                className="grid size-8.5 shrink-0 cursor-pointer place-items-center rounded-xl border border-line bg-surface/80 text-secondary transition-colors hover:border-ink/25 hover:bg-surface hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:hidden"
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.9"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M4 7h16M4 12h16M4 17h16" />
                </svg>
              </button>

              <Link
                to="/"
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full text-sm font-semibold tracking-[-0.02em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:hidden"
              >
                <KipivoIcon size={21} />
                <span className="hidden min-[380px]:inline">Kipivo</span>
              </Link>

              <span className="hidden truncate text-sm font-medium text-ink lg:inline">
                {sectionTitles[section]}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
              <WebPreferences {...preferences} disabled={!hydrated} />
              {viewer && (
                <button
                  type="button"
                  aria-label={t("console.openAccountLabel")}
                  onClick={() => openAccountDialog("profile")}
                  className="btn-pill-sm size-8.5 shrink-0 p-0 sm:w-auto sm:max-w-[10rem] sm:gap-2 sm:pl-1.5 sm:pr-3 lg:hidden"
                >
                  <span
                    aria-hidden="true"
                    className="relative grid size-6 shrink-0 place-items-center rounded-full bg-ink text-[11px] font-semibold text-canvas"
                  >
                    {userInitials(viewer.name, viewer.email)}
                    {!viewer.emailVerified && (
                      <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-surface" />
                    )}
                  </span>
                  <span className="hidden truncate sm:inline">{viewer.name}</span>
                </button>
              )}
            </div>
          </div>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-7 sm:px-8 sm:py-8">
          {loadFailed ? (
            <div className="web-card mx-auto mt-10 max-w-md p-6 text-center sm:p-8">
              <p role="alert" className="text-sm text-destructive">
                {t("error.unavailable")}
              </p>
              <Button
                type="button"
                className="mt-5 px-5 text-sm"
                onClick={() => void loadBootstrap()}
              >
                {t("console.retry")}
              </Button>
            </div>
          ) : !viewer ? (
            <div aria-busy="true" className="grid gap-6">
              <p role="status" className="sr-only">
                {t("console.loading")}
              </p>
              <div className="grid gap-2">
                <div className="h-8 w-52 max-w-full animate-pulse rounded-lg bg-hover" />
                <div className="h-4 w-64 max-w-full animate-pulse rounded bg-hover" />
              </div>
              <div className="web-card h-24 animate-pulse" />
              <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
                <div className="web-card h-72 animate-pulse" />
                <div className="grid gap-6">
                  <div className="web-card h-44 animate-pulse" />
                  <div className="web-card h-44 animate-pulse" />
                </div>
              </div>
            </div>
          ) : (
            <>
              {/* Inline status / error banners */}
              {(topError || (verified && viewer.emailVerified) || verifySent) && (
                <div className="mb-5 grid gap-2">
                  {topError && (
                    <p
                      role="alert"
                      className="rounded-xl border border-destructive/30 bg-destructive/8 px-4 py-2.5 text-sm text-destructive"
                    >
                      {t(`error.${topError}`)}
                    </p>
                  )}
                  {verified && viewer.emailVerified && (
                    <p
                      role="status"
                      className="rounded-xl border border-emerald-500/25 bg-emerald-500/8 px-4 py-2.5 text-sm text-ink"
                    >
                      {t("auth.verifySuccess")}
                    </p>
                  )}
                  {verifySent && (
                    <p
                      role="status"
                      className="rounded-xl border border-line bg-surface px-4 py-2.5 text-sm text-secondary"
                    >
                      {t("auth.verificationSent")}
                    </p>
                  )}
                </div>
              )}

              {section === "overview" && (
                <>
                  {/* Header band */}
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div className="min-w-0">
                      <h1 className="text-2xl leading-tight font-semibold tracking-[-0.03em] text-ink wrap-anywhere sm:text-[1.75rem]">
                        {t("welcome", { name: viewer.name })}
                      </h1>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-secondary">
                        <span className="wrap-anywhere">{viewer.email}</span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-0.5 text-xs font-medium text-secondary">
                          <span
                            className={`size-1.5 rounded-full ${viewer.emailVerified ? "bg-emerald-500" : "bg-amber-500"}`}
                            aria-hidden="true"
                          />
                          {viewer.emailVerified
                            ? t("auth.emailVerified")
                            : t("auth.emailUnverified")}
                        </span>
                        {!viewer.emailVerified && capabilities.email && (
                          <button
                            type="button"
                            className="cursor-pointer text-xs font-medium text-ink underline underline-offset-4 disabled:opacity-50"
                            disabled={verifyPending}
                            onClick={() => void resendVerification()}
                          >
                            {t("auth.resendVerification")}
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to="/device"
                        className="btn-primary min-h-9.5 px-4 py-1.5 text-xs sm:text-[13px]"
                      >
                        {t("console.connectDesktop")}
                      </Link>
                    </div>
                  </div>

                  {/* Key metrics strip */}
                  <section className="web-card mt-6 grid divide-y divide-line sm:grid-cols-3 sm:divide-x sm:divide-y-0">
                    <div className="px-5 py-4 sm:px-6">
                      <p className="text-xs font-medium text-secondary">
                        {t("console.metricDesktop")}
                      </p>
                      <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
                        {sessionsLoading ? "—" : desktopCount}
                      </p>
                      <p className="mt-0.5 text-xs text-secondary">
                        {t("console.metricDesktopSub", { count: desktopCount })}
                      </p>
                    </div>
                    <div className="px-5 py-4 sm:px-6">
                      <p className="text-xs font-medium text-secondary">
                        {t("console.metricSessions")}
                      </p>
                      <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
                        {sessionsLoading ? "—" : sessions.length}
                      </p>
                      <p className="mt-0.5 text-xs text-secondary">
                        {t("console.metricSessionsSub")}
                      </p>
                    </div>
                    <div className="px-5 py-4 sm:px-6">
                      <p className="text-xs font-medium text-secondary">
                        {t("console.metricAuth")}
                      </p>
                      <p className="mt-1 font-mono text-2xl font-semibold tracking-tight text-ink tabular-nums">
                        {accounts.length}
                      </p>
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
                      onRefresh={loadSessions}
                      onSignedOut={handleSignedOut}
                    />

                    {/* Secondary rail */}
                    <aside className="grid min-w-0 gap-6">
                      {deviceCodeCard}

                      {/* Account & security summary linking into AccountDialog */}
                      <section className="web-card p-5">
                        <h2 className="text-sm font-semibold tracking-[-0.015em] text-ink">
                          {t("console.securityPanelTitle")}
                        </h2>
                        <dl className="mt-3 divide-y divide-line text-sm">
                          <div className="flex items-center justify-between gap-3 py-3 first:pt-1">
                            <div className="min-w-0">
                              <dt className="text-xs text-secondary">
                                {t("console.securityProfile")}
                              </dt>
                              <dd className="mt-0.5 truncate font-medium text-ink">
                                {viewer.name}
                              </dd>
                            </div>
                            <button
                              type="button"
                              onClick={() => openAccountDialog("profile")}
                              className="btn-ghost-sm shrink-0 text-ink"
                            >
                              {t("console.actionEdit")}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-3 py-3">
                            <div className="min-w-0">
                              <dt className="text-xs text-secondary">
                                {t("console.securityPassword")}
                              </dt>
                              <dd className="mt-0.5 font-medium text-ink">
                                {viewer.hasPassword
                                  ? t("console.securityPasswordSet")
                                  : t("console.securityPasswordUnset")}
                              </dd>
                            </div>
                            <button
                              type="button"
                              onClick={() => openAccountDialog("security")}
                              className="btn-ghost-sm shrink-0 text-ink"
                            >
                              {viewer.hasPassword
                                ? t("console.actionChange")
                                : t("console.actionSet")}
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-3 py-3 last:pb-1">
                            <div className="min-w-0">
                              <dt className="text-xs text-secondary">
                                {t("console.securityLinked")}
                              </dt>
                              <dd className="mt-0.5 font-medium text-ink tabular-nums">
                                {t("console.securityLinkedCount", { count: accounts.length })}
                              </dd>
                            </div>
                            <button
                              type="button"
                              onClick={() => openAccountDialog("linked")}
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
              )}

              {section === "sessions" && (
                <div className="grid gap-6">
                  <div className="flex flex-wrap items-end justify-between gap-4">
                    <div>
                      <h1 className="text-2xl leading-tight font-semibold tracking-[-0.03em] text-ink">
                        {t("console.navSessions")}
                      </h1>
                      <p className="mt-1 text-sm text-secondary">
                        {t("console.metricSessionsSub")}
                      </p>
                    </div>
                    <Link
                      to="/device"
                      className="btn-primary min-h-9.5 px-4 py-1.5 text-xs sm:text-[13px]"
                    >
                      {t("console.connectDesktop")}
                    </Link>
                  </div>
                  <ConsoleSessionsPanel
                    sessions={sessions}
                    loading={sessionsLoading}
                    loadError={sessionsError}
                    onRefresh={loadSessions}
                    onSignedOut={handleSignedOut}
                  />
                </div>
              )}

              {section === "device" && (
                <div className="grid gap-6">
                  <div>
                    <h1 className="text-2xl leading-tight font-semibold tracking-[-0.03em] text-ink">
                      {t("console.navAuthorize")}
                    </h1>
                    <p className="mt-1 text-sm text-secondary">{t("console.devicePanelBody")}</p>
                  </div>

                  <div className="grid items-start gap-6 md:grid-cols-[minmax(0,24rem)_minmax(0,1fr)]">
                    {deviceCodeCard}

                    <section className="web-card p-5 sm:p-6">
                      <h2 className="text-sm font-semibold tracking-[-0.015em] text-ink">
                        {t("console.desktopStepsTitle")}
                      </h2>
                      <ol className="mt-4 divide-y divide-line text-sm">
                        {[
                          t("console.desktopStep1"),
                          t("console.desktopStep2"),
                          t("console.desktopStep3"),
                        ].map((step, index) => (
                          <li
                            key={step}
                            className="flex items-start gap-3 py-3 first:pt-0 last:pb-0"
                          >
                            <span className="mt-0.5 grid size-5 shrink-0 place-items-center rounded-full border border-line bg-canvas font-mono text-[11px] font-medium text-secondary tabular-nums">
                              {index + 1}
                            </span>
                            <span className="leading-relaxed text-secondary">{step}</span>
                          </li>
                        ))}
                      </ol>
                    </section>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {viewer && (
        <AccountDialog
          open={accountOpen}
          tab={accountTab}
          viewer={viewer}
          capabilities={capabilities}
          accounts={accounts}
          sessions={sessions}
          sessionsLoading={sessionsLoading}
          sessionsError={sessionsError}
          verifyPending={verifyPending}
          verifySent={verifySent}
          onOpenChange={setAccountOpen}
          onTabChange={setAccountTab}
          onRefreshViewer={refreshViewer}
          onRefreshAccounts={loadAccounts}
          onRefreshSessions={loadSessions}
          onResendVerification={resendVerification}
          onSignedOut={handleSignedOut}
        />
      )}
    </div>
  );
}
