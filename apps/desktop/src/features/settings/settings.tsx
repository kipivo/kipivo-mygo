import {
  Box,
  Check,
  CircleUserRound,
  Database,
  Globe2,
  Monitor,
  Plug,
  ShieldCheck,
  Unplug,
} from "lucide-react";
import { useState } from "react";
import type { Workspace } from "../../app/controller.js";
import { Dialog } from "../../components/dialog.js";
import { Account } from "./account.js";
import { DataPrivacy } from "./settings-data.js";
import { Models } from "./settings-models.js";
import { Appearance } from "./settings-preferences.js";

function Access({ app }: { app: Workspace }) {
  const { state: s, t, busy } = app;
  const [domain, setDomain] = useState("");
  const cli =
    s.active.source === "codex" ? t.codexAccess : s.active.source === "pi" ? t.piAccess : undefined;
  return (
    <div className="stack access">
      <div className="access-row">
        <ShieldCheck />
        <div>
          <strong>{t.allowWrites}</strong>
          <p>{cli ?? (s.allowWrite ? t.writeDetails : t.readDetails)}</p>
        </div>
        <button
          className="toggle"
          aria-label={t.allowWrites}
          role="switch"
          aria-checked={s.allowWrite}
          disabled={busy}
          onClick={() => void app.grant("write", !s.allowWrite)}
        >
          <span />
        </button>
      </div>
      {!cli && (
        <>
          <div className="access-row">
            <Globe2 />
            <div>
              <strong>{s.browserHost || t.browserOff}</strong>
              <p>{s.browserHost ? t.browserHintOn : t.browserHint}</p>
            </div>
            {s.browserHost && (
              <button
                className="secondary"
                disabled={busy}
                onClick={() => void app.grant("browser", false)}
              >
                {t.revoke}
              </button>
            )}
          </div>
          {!s.browserHost && (
            <form
              className="domain"
              onSubmit={(e) => {
                e.preventDefault();
                void app.grant("browser", true, domain);
              }}
            >
              <input
                aria-label={t.domain}
                autoCapitalize="off"
                spellCheck={false}
                placeholder="docs.example.com"
                value={domain}
                maxLength={253}
                required
                onChange={(e) => setDomain(e.target.value)}
              />
              <button type="submit" className="primary" disabled={busy || !domain.trim()}>
                {t.grant}
              </button>
            </form>
          )}
        </>
      )}
      <p className="footnote">{t.accessNote}</p>
    </div>
  );
}

function Agent({ app }: { app: Workspace }) {
  const { state: s, t, busy } = app;
  return (
    <section className="stack">
      <div className="tool-title">
        <h3>{t.installedCLI}</h3>
        <button
          className="secondary"
          data-test="discover"
          disabled={busy}
          onClick={() => void app.tools("discover")}
        >
          {t.discover}
        </button>
      </div>
      <p>{t.cliDetails}</p>
      {(["codex", "pi"] as const).map((key) => (
        <div key={key} className="tool-line" data-test={key + "-tool"}>
          <div>
            <b>{key === "codex" ? "Codex CLI" : "Pi CLI"}</b>
            <small>{s[key] || t.cliMissing}</small>
          </div>
          {s[key] && (
            <button
              type="button"
              className="icon"
              aria-label={t.removeAgent}
              title={t.removeAgent}
              disabled={busy}
              onClick={() => void app.tools("remove-" + key)}
            >
              <Unplug />
            </button>
          )}
          <button
            className="secondary"
            type="button"
            disabled={busy}
            onClick={() => void app.tools(key)}
          >
            {s[key] ? t.replaceAgent : t.chooseAgent}
          </button>
          {s[key] && (
            <button
              className="primary"
              disabled={busy}
              onClick={() => {
                void app.chat("model", 0, key).then((ok) => {
                  if (ok) app.openPanel();
                });
              }}
            >
              {s.active.source === key ? t.active : t.useCLI}
            </button>
          )}
        </div>
      ))}
      <h3 className="tool-heading">{t.external} · ACP</h3>
      <p>{t.externalDetails}</p>
      <div className="connection">
        <Plug />
        <strong>{s.external || t.noAgent}</strong>
        {s.external && (
          <button
            className="icon"
            disabled={busy}
            aria-label={t.removeAgent}
            title={t.removeAgent}
            onClick={() => void app.external(true)}
          >
            <Unplug />
          </button>
        )}
        <button className="secondary" disabled={busy} onClick={() => void app.external(false)}>
          {s.external ? t.replaceAgent : t.chooseAgent}
        </button>
      </div>
      <p>{t.externalWarning}</p>
      <p className="footnote">{t.externalSession}</p>
      {s.external && (
        <div className="buttons">
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              if (app.isExternal) {
                app.openPanel();
                return;
              }
              void app.chat("model", 0, "acp").then((ok) => {
                if (ok) app.openPanel();
              });
            }}
          >
            <Check />
            {app.isExternal ? t.active : t.save}
          </button>
        </div>
      )}
    </section>
  );
}

export function Settings({ app }: { app: Workspace }) {
  const { panel, busy, t, openPanel, failure } = app;
  if (!panel) return null;
  const isAccess = panel === "access";
  const login = !!app.state.account.code;
  return (
    <Dialog
      title={isAccess ? t.rights : t.settings}
      closeLabel={t.close}
      close={() => (login ? void app.cancelLogin() : openPanel())}
      compact={isAccess}
      locked={busy && !login}
    >
      {!isAccess && (
        <div className="tabs">
          {(
            [
              ["models", t.models, Box],
              ["agent", t.localTools, Plug],
              ["appearance", t.appearance, Monitor],
              ["account", t.account, CircleUserRound],
              ["data", t.dataPrivacy, Database],
            ] as const
          ).map(([key, label, Icon]) => (
            <button
              key={key}
              aria-pressed={panel === key}
              disabled={busy || login}
              onClick={() => openPanel(key)}
            >
              <Icon />
              {label}
            </button>
          ))}
        </div>
      )}
      <div className="modal-body">
        {panel === "models" ? (
          <Models app={app} />
        ) : panel === "agent" ? (
          <Agent app={app} />
        ) : panel === "appearance" ? (
          <Appearance app={app} />
        ) : panel === "account" ? (
          <Account app={app} />
        ) : panel === "data" ? (
          <DataPrivacy app={app} />
        ) : (
          <Access app={app} />
        )}
        {failure && (
          <div className="error" role="alert">
            {failure}
          </div>
        )}
      </div>
    </Dialog>
  );
}
