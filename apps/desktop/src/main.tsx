import { HotkeysProvider } from "@tanstack/react-hotkeys";
import { CircleAlert, Loader2, X } from "lucide-react";
import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { useWorkspace, type Workspace } from "./app/controller.js";
import { desktopHotkeys } from "./app/hotkeys.js";
import { Composer } from "./features/workbench/composer.js";
import { Header } from "./features/workbench/header.js";
import { Sidebar } from "./features/workbench/sidebar.js";
import { useShells } from "./features/workbench/terminal.js";
import { Transcript } from "./features/workbench/transcript.js";
import mark from "./kipivo.svg";
import "./styles/style.css";
import "./styles/surfaces.css";
import "./styles/workbench.css";

const Settings = lazy(async () => ({
  default: (await import("./features/settings/settings.js")).Settings,
}));

function Application() {
  const control = useWorkspace();
  const shells = useShells(control);
  const { state, t, failure, pending } = control;
  if (!state)
    return (
      <div className="startup drag">
        <img src={mark} alt="Kipivo" />
        {failure ? (
          <>
            <p role="alert">{failure}</p>
            <button className="secondary" onClick={() => void control.load()}>
              {t.retry}
            </button>
          </>
        ) : (
          <span className="startup-spinner" role="status" aria-label={t.working}>
            <Loader2 className="spin" />
          </span>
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
      {app.panel && (
        <Suspense fallback={null}>
          <Settings app={app} />
        </Suspense>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(
  <HotkeysProvider appHotkeys={desktopHotkeys} defaultOptions={{ hotkey: { target: window } }}>
    <Application />
  </HotkeysProvider>,
);
