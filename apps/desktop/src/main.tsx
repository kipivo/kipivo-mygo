import { HotkeysProvider, useAppHotkeys, useFormatForDisplay } from "@tanstack/react-hotkeys";
import {
  CircleAlert,
  GitCompareArrows,
  CalendarClock,
  FolderOpen,
  ChevronDown,
  MessageSquare,
  PanelLeft,
  PanelLeftClose,
  Search,
  Settings2,
  SquarePen,
  Trash2,
  X,
  History,
  FolderClock,
  SlidersHorizontal,
  Globe2,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { ProjectChanges } from "./changes.js";
import { Composer } from "./composer.js";
import { useWorkspace, type Workspace } from "./controller.js";
import { Dialog } from "./dialog.js";
import { desktopHotkeys } from "./hotkeys.js";
import mark from "./kipivo.svg";
import { Settings } from "./settings.js";
import { Tasks } from "./tasks.js";
import { useShells } from "./terminal.js";
import { Transcript } from "./transcript.js";
import "./style.css";
import "./surfaces.css";
import "./workbench.css";

function Sidebar({ app }: { app: Workspace }) {
  const { state: s, t, query, setQuery, search, busy } = app;
  const hotkeys = useAppHotkeys();
  const formatForDisplay = useFormatForDisplay();
  const [deleting, setDeleting] = useState<number>();
  const chats = s.chats.filter((c) =>
    (c.title || t.newChat).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  );
  return (
    <aside aria-label={t.recent}>
      <div className="sidebar-top drag">
        <button
          className="icon"
          title={t.hideSidebar}
          aria-label={t.hideSidebar}
          onClick={() => app.setSide(false)}
        >
          <PanelLeftClose />
        </button>
      </div>
      <nav>
        <button
          className="create"
          onClick={() => void app.chat("new")}
          disabled={busy}
          data-test="new-chat"
        >
          <SquarePen />
          {t.newChat}
          <kbd>{hotkeys["chat.new"].hotkey && formatForDisplay(hotkeys["chat.new"].hotkey)}</kbd>
        </button>
        <label className="search">
          <Search />
          <input
            aria-label={t.searchChats}
            ref={search}
            placeholder={t.searchChats}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setQuery("");
                e.currentTarget.blur();
              }
            }}
          />
          {query ? (
            <button
              className="icon small"
              aria-label={t.clear}
              type="button"
              onClick={() => setQuery("")}
            >
              <X />
            </button>
          ) : (
            <kbd>
              {hotkeys["chat.search"].hotkey && formatForDisplay(hotkeys["chat.search"].hotkey)}
            </kbd>
          )}
        </label>
      </nav>
      <div className="section-heading">{s.history ? t.currentChats : t.recent}</div>
      <div className="chats">
        {chats.map((chat) => (
          <div className="chat-row" data-active={s.active.id === chat.id} key={chat.id}>
            <button
              title={chat.title || t.newChat}
              className="chat-link"
              aria-current={s.active.id === chat.id}
              onClick={() => void app.chat("open", chat.id)}
              disabled={busy}
            >
              <MessageSquare />
              <span>{chat.title || t.newChat}</span>
            </button>
            {chat.title && (
              <button
                className="icon small delete"
                disabled={busy}
                onClick={() => setDeleting(chat.id)}
                title={t.deleteChat}
                aria-label={t.deleteChat}
              >
                <Trash2 />
              </button>
            )}
          </div>
        ))}
        {chats.length === 0 && <p className="no-result">{t.noChats}</p>}
        {!!s.recent.length && !query && (
          <>
            <div className="section-heading">{t.recentProjects}</div>
            {s.recent.map((p) => (
              <button
                key={p.id}
                className="recent-project"
                disabled={busy}
                title={p.name}
                onClick={() => void app.reopen(p.id)}
              >
                <FolderClock />
                <span>{p.name}</span>
                <small>{p.count}</small>
              </button>
            ))}
          </>
        )}
      </div>
      <div className="sidebar-bottom">
        {s.historyError && (
          <p className="warning" role="alert">
            {t.storageWarning}{" "}
            <button className="secondary" disabled={busy} onClick={() => void app.history(true)}>
              {t.retry}
            </button>
          </p>
        )}
        <button
          className="history-pref"
          data-test="history"
          role="switch"
          aria-checked={s.history}
          title={s.history ? t.stored : t.ephemeral}
          aria-label={t.history}
          disabled={busy || s.account.status === "offline"}
          onClick={() => void app.history(!s.history)}
        >
          <History />
          <span>{s.history ? t.stored : t.historyHint}</span>
          <i />
        </button>
        <button
          className="preferences"
          data-test="settings"
          onClick={() => app.openPanel("models")}
          disabled={busy}
        >
          <img alt="" src={mark} />
          <strong>Kipivo</strong>
          <span title={s.account.email || undefined}>
            {s.account.status === "signedIn"
              ? s.account.name || t.signedIn
              : s.account.status === "offline"
                ? t.account
                : "MyGo"}
          </span>
          <Settings2 aria-label={t.settings} />
        </button>
      </div>
      {deleting !== undefined && (
        <Dialog
          title={t.deleteChat}
          closeLabel={t.close}
          compact
          close={() => setDeleting(undefined)}
        >
          <div className="modal-body stack">
            <p>{t.deleteChatBody}</p>
            <div className="buttons">
              <button className="secondary" onClick={() => setDeleting(undefined)}>
                {t.cancel}
              </button>
              <button
                className="danger"
                onClick={() => {
                  void app.chat("delete", deleting);
                  setDeleting(undefined);
                }}
              >
                {t.delete}
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </aside>
  );
}

function Header({ app, terminal }: { app: Workspace; terminal: ReactNode }) {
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

function Application() {
  const control = useWorkspace();
  const shells = useShells(control);
  const { state, t, failure, pending } = control;
  if (!state)
    return (
      <div className="startup drag">
        <img src={mark} alt="Kipivo" />
        {failure && (
          <>
            <p role="alert">{failure}</p>
            <button className="secondary" onClick={() => void control.load()}>
              {t.retry}
            </button>
          </>
        )}
      </div>
    );
  const app: Workspace = { ...control, state };
  const empty = !state.messages.length && !pending;
  return (
    <div key={state.account.epoch} className={app.showSide ? "layout" : "layout collapsed"}>
      {app.showSide && <Sidebar app={app} />}
      <main>
        <Header app={app} terminal={shells.button} />
        {empty ? (
          <div className="welcome">
            <div className="welcome-block">
              <div className="greeting">
                <img src={mark} alt="Kipivo" />
                <h1>{t.greeting}</h1>
              </div>
              <Composer app={app} empty />
            </div>
          </div>
        ) : (
          <>
            <Transcript app={app} />
            <Composer app={app} empty={false} />
          </>
        )}
        {shells.dock}
        {!!failure && !app.panel && (
          <div className="notice" role="alert">
            <CircleAlert />
            {failure}
            <button className="icon small" aria-label={t.close} onClick={() => app.fail(undefined)}>
              <X />
            </button>
          </div>
        )}
      </main>
      <Settings app={app} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <HotkeysProvider appHotkeys={desktopHotkeys} defaultOptions={{ hotkey: { target: window } }}>
    <Application />
  </HotkeysProvider>,
);
