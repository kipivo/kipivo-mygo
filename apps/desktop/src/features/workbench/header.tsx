import {
  CalendarClock,
  ChevronDown,
  FolderOpen,
  GitCompareArrows,
  Globe2,
  PanelLeft,
  SlidersHorizontal,
  SquarePen,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import type { Workspace } from "../../app/controller.js";
import { ProjectChanges } from "./changes.js";
import { Tasks } from "./tasks.js";

function formatShortTokens(n: number) {
  if (n >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(n >= 10000 ? 0 : 1)}K`;
  return String(n);
}

export function Header({ app, terminal }: { app: Workspace; terminal: ReactNode }) {
  const [changes, setChanges] = useState(false);
  const [tasks, setTasks] = useState(false);
  const { state: s, t, busy } = app;
  const usage = s.usage;
  const used = usage.used ?? 0;
  const pct = usage.window ? Math.min(100, Math.round((used / usage.window) * 100)) : 0;
  const ringCirc = 2 * Math.PI * 5.5;
  const ringOffset = ringCirc * (1 - pct / 100);
  const gaugeTone = pct >= 90 ? "critical" : pct >= 75 ? "warn" : "normal";

  return (
    <header className="drag">
      {!app.showSide && (
        <button
          className="icon"
          aria-label={t.showSidebar}
          title={t.showSidebar}
          onClick={() => app.setSide(true)}
        >
          <PanelLeft />
        </button>
      )}
      <button
        type="button"
        className="project"
        data-test="project"
        aria-label={s.project ? t.switchProject : t.openProject}
        title={s.project || t.openProject}
        onClick={() => void app.choose()}
        disabled={busy}
      >
        <FolderOpen />
        <span>{s.project || t.openProject}</span>
        <ChevronDown size={13} />
      </button>
      {s.active.title && (
        <>
          <span className="slash">/</span>
          <span className="header-title">{s.active.title}</span>
        </>
      )}
      <div className="space" />
      {s.browserHost && (
        <button
          className="control host"
          title={s.browserHost}
          disabled={busy}
          onClick={() => app.openPanel("access")}
        >
          <Globe2 />
          <span>{s.browserHost}</span>
        </button>
      )}
      {!!usage.window && (
        <span
          className="usage context-gauge"
          data-tone={gaugeTone}
          title={`${t.context}: ${usage.estimated ? "≈ " : ""}${used.toLocaleString()} / ${usage.window.toLocaleString()} (${pct}%)`}
        >
          <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden="true">
            <circle cx="7" cy="7" r="5.5" fill="none" stroke="var(--edge)" strokeWidth="1.8" />
            <circle
              cx="7"
              cy="7"
              r="5.5"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.8"
              strokeLinecap="round"
              strokeDasharray={ringCirc}
              strokeDashoffset={ringOffset}
              transform="rotate(-90 7 7)"
            />
          </svg>
          <span>{formatShortTokens(used)}</span>
        </span>
      )}
      <button
        className="icon"
        data-test="tasks"
        disabled={busy || s.account.status === "offline"}
        aria-label={t.activity}
        title={t.activity}
        onClick={() => setTasks(true)}
      >
        <CalendarClock />
      </button>
      {tasks && <Tasks app={app} close={() => setTasks(false)} />}
      {terminal}
      {s.project && (
        <button
          className="icon"
          data-test="changes"
          disabled={busy}
          title={t.changes}
          aria-label={t.changes}
          onClick={() => setChanges(true)}
        >
          <GitCompareArrows />
        </button>
      )}
      {changes && <ProjectChanges app={app} close={() => setChanges(false)} />}
      {!app.showSide && (
        <button
          className="icon"
          title={t.newChat}
          aria-label={t.newChat}
          disabled={busy}
          onClick={() => void app.chat("new")}
        >
          <SquarePen />
        </button>
      )}
      <button
        className="icon"
        title={t.settings}
        aria-label={t.settings}
        disabled={busy}
        onClick={() => app.openPanel("models")}
      >
        <SlidersHorizontal />
      </button>
    </header>
  );
}
