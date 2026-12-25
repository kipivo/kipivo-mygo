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

export function Header({ app, terminal }: { app: Workspace; terminal: ReactNode }) {
  const [changes, setChanges] = useState(false);
  const [tasks, setTasks] = useState(false);
  const { state: s, t, busy } = app;
  const usage = s.usage;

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
        <span className="usage" title={t.context}>
          {usage.estimated ? "≈ " : ""}
          {(usage.used ?? 0).toLocaleString()} / {usage.window.toLocaleString()}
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
