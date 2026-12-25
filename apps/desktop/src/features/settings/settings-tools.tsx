import { Ban, Check, FolderPen, Plug, ShieldAlert, Terminal, Unplug } from "lucide-react";
import type { Workspace } from "../../app/controller.js";
import { DefaultSourceButton, InfoTip, SettingsGroup } from "./settings-group.js";

const CLI_TOOLS = [
  {
    key: "codex",
    title: "Codex CLI",
    primaryCapKey: "capWorkspaceWrite",
    shellCapKey: "capShellOn",
    shellEnabled: true,
  },
  {
    key: "pi",
    title: "Pi CLI",
    primaryCapKey: "capProjectTools",
    shellCapKey: "capShellOff",
    shellEnabled: false,
  },
] as const;

export function LocalTools({ app }: { app: Workspace }) {
  const { state: s, t, busy } = app;

  return (
    <div className="settings-sections">
      <SettingsGroup
        title={
          <span className="group-title-with-tip">
            <span>{t.installedCLI}</span>
            <InfoTip text={t.cliDetails} />
          </span>
        }
        action={
          <button
            className="secondary"
            data-test="discover"
            disabled={busy}
            onClick={() => void app.tools("discover")}
          >
            {t.discover}
          </button>
        }
      >
        {CLI_TOOLS.map(({ key, title, primaryCapKey, shellCapKey, shellEnabled }) => {
          const installedPath = s[key];
          const ShellIcon = shellEnabled ? Terminal : Ban;
          return (
            <div key={key} className="settings-row tool-line" data-test={key + "-tool"}>
              <div className="settings-row-meta">
                <div className="tool-head-line">
                  <b>{title}</b>
                  <span className="cap-pill">
                    <FolderPen />
                    {t[primaryCapKey]}
                  </span>
                  <span className={shellEnabled ? "cap-pill" : "cap-pill muted-pill"}>
                    <ShellIcon />
                    {t[shellCapKey]}
                  </span>
                </div>
                <small className="mono-value">{installedPath || t.cliMissing}</small>
              </div>
              <div className="settings-row-control">
                {installedPath && <DefaultSourceButton app={app} sourceId={key} />}
                {installedPath && (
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
                  {installedPath ? t.replaceAgent : t.chooseAgent}
                </button>
                {installedPath && (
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
            </div>
          );
        })}
      </SettingsGroup>

      <SettingsGroup
        title={
          <span className="group-title-with-tip">
            <span>{`${t.external} · ACP`}</span>
            <InfoTip text={`${t.externalDetails} ${t.externalWarning} ${t.externalSession}`} />
          </span>
        }
      >
        <div className="settings-row connection">
          <div className="connection-lead">
            <Plug />
            <div className="settings-row-meta">
              <strong>{s.external || t.noAgent}</strong>
              <div className="cap-row">
                <span className="cap-pill warn-pill">
                  <ShieldAlert />
                  {t.capSystemPerm}
                </span>
                <span className="cap-pill">ACP v1 · stdio</span>
              </div>
            </div>
          </div>
          <div className="settings-row-control">
            {s.external && <DefaultSourceButton app={app} sourceId="acp" />}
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
        </div>
        {s.external && (
          <div className="settings-block">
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
          </div>
        )}
      </SettingsGroup>
    </div>
  );
}
