import type { Viewer } from "@kipivo/contract/api";
import { useTranslations } from "@kipivo/i18n/web";
import { KipivoIcon } from "@kipivo/ui";
import { Link } from "@tanstack/react-router";
import { useEffect } from "react";
import { userInitials } from "../account/session-utils.js";

export type ConsoleSection = "overview" | "sessions" | "device";

interface ConsoleSidebarProps {
  section: ConsoleSection;
  viewer: Viewer | null | undefined;
  sessionsCount: number | null;
  mobileOpen: boolean;
  onSelectSection: (section: ConsoleSection) => void;
  onOpenAccount: () => void;
  onCloseMobile: () => void;
}

const navItems: readonly {
  id: ConsoleSection;
  labelKey: "console.navOverview" | "console.navSessions" | "console.navAuthorize";
  icon: string;
}[] = [
  {
    id: "overview",
    labelKey: "console.navOverview",
    icon: "M4 5.5A1.5 1.5 0 0 1 5.5 4h4A1.5 1.5 0 0 1 11 5.5v4A1.5 1.5 0 0 1 9.5 11h-4A1.5 1.5 0 0 1 4 9.5v-4ZM13 5.5A1.5 1.5 0 0 1 14.5 4h4A1.5 1.5 0 0 1 20 5.5v4a1.5 1.5 0 0 1-1.5 1.5h-4A1.5 1.5 0 0 1 13 9.5v-4ZM4 14.5A1.5 1.5 0 0 1 5.5 13h4a1.5 1.5 0 0 1 1.5 1.5v4A1.5 1.5 0 0 1 9.5 20h-4A1.5 1.5 0 0 1 4 18.5v-4ZM13 14.5a1.5 1.5 0 0 1 1.5-1.5h4a1.5 1.5 0 0 1 1.5 1.5v4a1.5 1.5 0 0 1-1.5 1.5h-4a1.5 1.5 0 0 1-1.5-1.5v-4Z",
  },
  {
    id: "sessions",
    labelKey: "console.navSessions",
    icon: "M3 5.5A1.5 1.5 0 0 1 4.5 4h15A1.5 1.5 0 0 1 21 5.5v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 14.5v-9ZM8 20h8m-4-4v4",
  },
  {
    id: "device",
    labelKey: "console.navAuthorize",
    icon: "M12 3 5 6v5c0 4.5 3 8.4 7 10 4-1.6 7-5.5 7-10V6l-7-3Zm-2.5 9.2 1.8 1.8 3.6-3.8",
  },
];

function SidebarBody({
  section,
  viewer,
  sessionsCount,
  isDrawer,
  onSelectSection,
  onOpenAccount,
  onCloseMobile,
}: {
  section: ConsoleSection;
  viewer: Viewer | null | undefined;
  sessionsCount: number | null;
  isDrawer: boolean;
  onSelectSection: (section: ConsoleSection) => void;
  onOpenAccount: () => void;
  onCloseMobile: () => void;
}) {
  const t = useTranslations("common");

  return (
    <div className="flex h-full flex-col">
      {/* Brand header */}
      <div className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line/70 px-4">
        <Link
          to="/"
          className="inline-flex min-w-0 items-center gap-2 rounded-full pr-1 text-[0.9375rem] font-semibold tracking-[-0.02em] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <KipivoIcon size={22} />
          <span>Kipivo</span>
          <span className="rounded-md border border-line bg-canvas px-1.5 py-0.5 text-[11px] font-medium text-secondary">
            {t("console.navLabel")}
          </span>
        </Link>
        {isDrawer && (
          <button
            type="button"
            aria-label={t("console.closeSidebar")}
            onClick={onCloseMobile}
            className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-lg text-secondary transition-colors hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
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
              <path d="M18 6 6 18M6 6l12 12" />
            </svg>
          </button>
        )}
      </div>

      {/* Primary navigation */}
      <nav aria-label={t("console.sidebarLabel")} className="flex-1 overflow-y-auto px-3 py-4">
        <ul className="grid gap-1">
          {navItems.map((item) => {
            const active = section === item.id;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  aria-current={active ? "page" : undefined}
                  onClick={() => {
                    onSelectSection(item.id);
                    if (isDrawer) onCloseMobile();
                  }}
                  className={`flex w-full cursor-pointer items-center justify-between gap-2.5 rounded-xl px-3 py-2 text-left text-[13.5px] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${
                    active
                      ? "bg-hover font-medium text-ink shadow-[inset_0_0_0_1px_var(--color-line)]"
                      : "text-secondary hover:bg-hover/70 hover:text-ink"
                  }`}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <svg
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="1.75"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                      className={active ? "shrink-0 text-ink" : "shrink-0 text-secondary"}
                    >
                      <path d={item.icon} />
                    </svg>
                    <span className="truncate">{t(item.labelKey)}</span>
                  </span>
                  {item.id === "sessions" && sessionsCount !== null && (
                    <span className="rounded-md bg-canvas px-1.5 py-0.5 font-mono text-[11px] text-secondary tabular-nums">
                      {sessionsCount}
                    </span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="mt-4 border-t border-line pt-4">
          <Link
            to="/"
            onClick={() => {
              if (isDrawer) onCloseMobile();
            }}
            className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-[13px] text-secondary transition-colors hover:bg-hover/70 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
            <span className="truncate">{t("console.backHome")}</span>
          </Link>
        </div>
      </nav>

      {/* Bottom account modal trigger */}
      <div className="shrink-0 border-t border-line p-3">
        {viewer ? (
          <button
            type="button"
            aria-label={isDrawer ? t("console.openAccount") : t("console.openAccountLabel")}
            onClick={() => {
              if (isDrawer) onCloseMobile();
              onOpenAccount();
            }}
            className="flex w-full cursor-pointer items-center gap-2.5 rounded-xl border border-transparent px-2.5 py-2 text-left transition-colors hover:border-line hover:bg-hover/80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <span
              aria-hidden="true"
              className="relative grid size-8 shrink-0 place-items-center rounded-full bg-ink text-xs font-semibold text-canvas"
            >
              {userInitials(viewer.name, viewer.email)}
              {!viewer.emailVerified && (
                <span className="absolute -top-0.5 -right-0.5 size-2 rounded-full bg-amber-500 ring-2 ring-surface" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-medium text-ink">{viewer.name}</p>
              <p className="truncate text-[11.5px] text-secondary">{viewer.email}</p>
            </div>
            <svg
              width="14"
              height="14"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              className="shrink-0 text-secondary"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        ) : (
          <div className="flex items-center gap-2.5 px-2.5 py-2">
            <div className="size-8 shrink-0 animate-pulse rounded-full bg-hover" />
            <div className="grid flex-1 gap-1.5">
              <div className="h-3 w-20 animate-pulse rounded bg-hover" />
              <div className="h-2.5 w-28 animate-pulse rounded bg-hover" />
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export function ConsoleSidebar({
  section,
  viewer,
  sessionsCount,
  mobileOpen,
  onSelectSection,
  onOpenAccount,
  onCloseMobile,
}: ConsoleSidebarProps) {
  useEffect(() => {
    if (!mobileOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") onCloseMobile();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileOpen, onCloseMobile]);

  return (
    <>
      {/* Desktop persistent left sidebar */}
      <aside className="sticky top-0 hidden h-dvh w-60 shrink-0 flex-col border-r border-line bg-surface/70 backdrop-blur-xl lg:flex">
        <SidebarBody
          section={section}
          viewer={viewer}
          sessionsCount={sessionsCount}
          isDrawer={false}
          onSelectSection={onSelectSection}
          onOpenAccount={onOpenAccount}
          onCloseMobile={onCloseMobile}
        />
      </aside>

      {/* Mobile slide-over navigation drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 flex lg:hidden" role="presentation">
          <div
            aria-hidden="true"
            className="fixed inset-0 bg-black/45 backdrop-blur-[2px]"
            onClick={onCloseMobile}
          />
          <aside className="relative z-10 flex h-dvh w-[17rem] max-w-[82vw] flex-col border-r border-line bg-surface shadow-[0_24px_72px_-18px_rgba(0,0,0,0.45)]">
            <SidebarBody
              section={section}
              viewer={viewer}
              sessionsCount={sessionsCount}
              isDrawer
              onSelectSection={onSelectSection}
              onOpenAccount={onOpenAccount}
              onCloseMobile={onCloseMobile}
            />
          </aside>
        </div>
      )}
    </>
  );
}
