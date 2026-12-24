import type { ActiveSession } from "@kipivo/contract/api";
import { type AccountError, useLocale, useTranslations } from "@kipivo/i18n/web";
import { ORPCError } from "@orpc/client";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { api } from "../account/api.js";
import { isDesktopSession, summarizeClient } from "../account/session-utils.js";

type SessionFilter = "all" | "desktop" | "browsers";

interface ConsoleSessionsPanelProps {
  sessions: ActiveSession[];
  loading: boolean;
  loadError: AccountError | null;
  onRefresh: () => Promise<void>;
  onSignedOut: (warning?: "signOutLocalOnly") => void;
}

export function ConsoleSessionsPanel({
  sessions,
  loading,
  loadError,
  onRefresh,
  onSignedOut,
}: ConsoleSessionsPanelProps) {
  const t = useTranslations("common");
  const { locale } = useLocale();
  const [filter, setFilter] = useState<SessionFilter>("all");
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<AccountError | null>(null);
  const [notice, setNotice] = useState<{ kind: "one" } | { kind: "others"; count: number } | null>(
    null,
  );

  const desktopSessions = sessions.filter((item) => isDesktopSession(item.userAgent));
  const browserSessions = sessions.filter((item) => !isDesktopSession(item.userAgent));
  const filteredSessions =
    filter === "desktop" ? desktopSessions : filter === "browsers" ? browserSessions : sessions;

  const dateFormat = new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  async function revokeSession(sessionId: string) {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const result = await api.sessions.revoke({ sessionId });
      if (result.current) {
        onSignedOut();
        return;
      }
      setNotice({ kind: "one" });
      await onRefresh();
    } catch (error) {
      if (error instanceof ORPCError && error.code === "SESSION_REVOCATION_FAILED") {
        onSignedOut("signOutLocalOnly");
      } else {
        setActionError("sessionRevoke");
      }
    } finally {
      setBusy(false);
    }
  }

  async function revokeOtherSessions() {
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const { count } = await api.sessions.revokeOthers();
      setNotice({ kind: "others", count });
      await onRefresh();
    } catch {
      setActionError("sessionRevoke");
    } finally {
      setBusy(false);
    }
  }

  const error = actionError ?? loadError;

  const filters: readonly { id: SessionFilter; label: string; count: number }[] = [
    { id: "all", label: t("console.filterAll"), count: sessions.length },
    { id: "desktop", label: t("console.filterDesktop"), count: desktopSessions.length },
    { id: "browsers", label: t("console.filterBrowsers"), count: browserSessions.length },
  ];

  return (
    <section className="web-card min-w-0 overflow-hidden">
      {/* Header toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4 sm:px-6">
        <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
          {t("account.sessionsHeading")}
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-ghost-sm disabled:opacity-50"
            disabled={busy || loading}
            onClick={() => void onRefresh()}
          >
            <svg
              width="13"
              height="13"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className={loading ? "animate-spin" : undefined}
            >
              <path d="M21 12a9 9 0 1 1-2.64-6.36L21 8" />
              <path d="M21 3v5h-5" />
            </svg>
            <span>{t("console.refreshSessions")}</span>
          </button>
          {sessions.length > 1 && (
            <button
              type="button"
              className="btn-ghost-sm text-ink underline-offset-4 hover:underline disabled:opacity-50"
              disabled={busy}
              onClick={() => void revokeOtherSessions()}
            >
              {t("account.revokeOthers")}
            </button>
          )}
        </div>
      </div>

      {/* Filter bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-canvas/50 px-5 py-2.5 sm:px-6">
        <div
          role="group"
          aria-label={t("console.filterLabel")}
          className="inline-flex flex-wrap items-center gap-1"
        >
          {filters.map((item) => {
            const active = filter === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.id)}
                className={`inline-flex h-7.5 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                  active ? "bg-ink text-canvas" : "text-secondary hover:bg-hover hover:text-ink"
                }`}
              >
                <span>{item.label}</span>
                <span
                  className={`font-mono text-[11px] tabular-nums ${
                    active ? "opacity-80" : "text-secondary"
                  }`}
                >
                  {item.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Feedback banners */}
      {(error || notice) && (
        <div className="border-b border-line px-5 py-3 sm:px-6">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(`error.${error}`)}
            </p>
          )}
          {notice && (
            <p role="status" className="text-sm text-secondary">
              {notice.kind === "one"
                ? t("account.sessionRevoked")
                : t("account.otherSessionsRevoked", { count: notice.count })}
            </p>
          )}
        </div>
      )}

      {/* Session rows */}
      {loading ? (
        <div className="divide-y divide-line px-5 sm:px-6" aria-busy="true">
          <p role="status" className="sr-only">
            {t("account.sessionsLoading")}
          </p>
          {[0, 1, 2].map((index) => (
            <div key={index} className="flex items-center justify-between gap-4 py-4">
              <div className="flex min-w-0 flex-1 items-center gap-3">
                <div className="size-9 shrink-0 animate-pulse rounded-xl bg-hover" />
                <div className="grid flex-1 gap-2">
                  <div className="h-3.5 w-36 max-w-full animate-pulse rounded bg-hover" />
                  <div className="h-3 w-52 max-w-full animate-pulse rounded bg-hover" />
                </div>
              </div>
              <div className="h-7 w-14 shrink-0 animate-pulse rounded-lg bg-hover" />
            </div>
          ))}
        </div>
      ) : filteredSessions.length === 0 ? (
        <div className="px-5 py-10 text-center sm:px-6">
          {filter === "desktop" ? (
            <>
              <p className="text-sm font-medium text-ink">{t("console.emptyDesktopTitle")}</p>
              <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-secondary">
                {t("console.emptyDesktopBody")}
              </p>
              <Link to="/device" className="btn-pill-sm mt-4">
                {t("console.connectDesktop")}
              </Link>
            </>
          ) : (
            <p className="text-sm text-secondary">
              {filter === "browsers" ? t("console.emptyBrowsers") : t("account.sessionsEmpty")}
            </p>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-line">
          {filteredSessions.map((item) => {
            const desktop = isDesktopSession(item.userAgent);
            const client = summarizeClient(item.userAgent);
            const label = item.current
              ? t("account.currentSession")
              : (client ?? t("account.otherSession"));
            return (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 transition-colors hover:bg-hover/60 sm:px-6"
              >
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <span
                    aria-hidden="true"
                    className={`mt-0.5 grid size-9 shrink-0 place-items-center rounded-xl border border-line bg-canvas ${
                      desktop ? "text-emerald-600 dark:text-emerald-400" : "text-secondary"
                    }`}
                  >
                    {desktop ? (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <rect x="3" y="4" width="18" height="12" rx="2" />
                        <path d="M8 20h8m-4-4v4" />
                      </svg>
                    ) : (
                      <svg
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <circle cx="12" cy="12" r="9" />
                        <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
                      </svg>
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-sm font-medium text-ink wrap-anywhere">{label}</p>
                      {item.current && (
                        <span className="inline-flex items-center rounded-full bg-accent/12 px-2 py-0.5 text-[11px] font-medium text-accent">
                          {t("console.badgeCurrent")}
                        </span>
                      )}
                      {desktop && (
                        <span className="inline-flex items-center rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                          {t("console.badgeDesktop")}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-secondary tabular-nums wrap-anywhere">
                      {t("account.sessionCreated", {
                        date: dateFormat.format(new Date(item.createdAt)),
                      })}
                      {item.ipAddress ? ` · ${item.ipAddress}` : ""}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  className="cursor-pointer rounded-lg border border-transparent px-2.5 py-1.5 text-xs font-medium text-secondary transition-colors hover:border-line hover:bg-surface hover:text-destructive focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-50"
                  disabled={busy}
                  onClick={() => void revokeSession(item.id)}
                >
                  {t("account.revokeSession")}
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {/* Subtle onboarding hint when viewing all sessions and no desktop is connected yet */}
      {!loading && filter === "all" && desktopSessions.length === 0 && sessions.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-canvas/40 px-5 py-3.5 text-xs text-secondary sm:px-6">
          <span>{t("console.emptyDesktopTitle")}</span>
          <Link to="/device" className="font-medium text-ink underline-offset-4 hover:underline">
            {t("console.connectDesktop")}
          </Link>
        </div>
      )}
    </section>
  );
}
