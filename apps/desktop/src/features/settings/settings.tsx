import {
  Ban,
  Box,
  Check,
  CircleUserRound,
  Database,
  FolderPen,
  Globe2,
  Plug,
  Search,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Star,
  Terminal,
  Unplug,
  X,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { Panel, Workspace } from "../../app/controller.js";
import { Dialog } from "../../components/dialog.js";
import { Account } from "./account.js";
import { DataPrivacy } from "./settings-data.js";
import { InfoTip, SettingsGroup } from "./settings-group.js";
import { Models } from "./settings-models.js";
import { Appearance } from "./settings-preferences.js";

type SettingsPanel = Exclude<Panel, "access">;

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

  function toggleDefault(sourceId: string) {
    const nextDefault = s.settings.defaultSource === sourceId ? "" : sourceId;
    void app.saveSettings({ ...s.settings, defaultSource: nextDefault });
  }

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
        {(["codex", "pi"] as const).map((key) => {
          const isDefault = s.settings.defaultSource === key;
          return (
            <div key={key} className="settings-row tool-line" data-test={key + "-tool"}>
              <div className="settings-row-meta">
                <div className="tool-head-line">
                  <b>{key === "codex" ? "Codex CLI" : "Pi CLI"}</b>
                  {key === "codex" ? (
                    <>
                      <span className="cap-pill">
                        <FolderPen />
                        {t.capWorkspaceWrite}
                      </span>
                      <span className="cap-pill">
                        <Terminal />
                        {t.capShellOn}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="cap-pill">
                        <FolderPen />
                        {t.capProjectTools}
                      </span>
                      <span className="cap-pill muted-pill">
                        <Ban />
                        {t.capShellOff}
                      </span>
                    </>
                  )}
                </div>
                <small className="mono-value">{s[key] || t.cliMissing}</small>
              </div>
              <div className="settings-row-control">
                {s[key] && (
                  <button
                    type="button"
                    className="icon star-btn"
                    aria-label={t.setDefault}
                    title={isDefault ? t.defaultBadge : t.setDefault}
                    aria-pressed={isDefault}
                    disabled={busy}
                    onClick={() => toggleDefault(key)}
                  >
                    <Star />
                  </button>
                )}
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
            {s.external && (
              <button
                type="button"
                className="icon star-btn"
                aria-label={t.setDefault}
                title={s.settings.defaultSource === "acp" ? t.defaultBadge : t.setDefault}
                aria-pressed={s.settings.defaultSource === "acp"}
                disabled={busy}
                onClick={() => toggleDefault("acp")}
              >
                <Star />
              </button>
            )}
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

export function Settings({ app }: { app: Workspace }) {
  const { panel, busy, t, openPanel, failure } = app;
  const [query, setQuery] = useState("");

  useEffect(() => {
    if (!panel) setQuery("");
  }, [panel]);

  const navItems = useMemo(
    () =>
      [
        {
          key: "account" as SettingsPanel,
          group: t.groupAccount,
          label: t.account,
          Icon: CircleUserRound,
          keywords: [
            "account",
            "login",
            "sign in",
            "device",
            "email",
            "账号",
            "登录",
            "设备",
            "退出",
          ],
        },
        {
          key: "appearance" as SettingsPanel,
          group: t.groupAccount,
          label: t.appearance,
          Icon: SlidersHorizontal,
          keywords: [
            "language",
            "theme",
            "dark",
            "light",
            "shortcut",
            "shell",
            "font",
            "instructions",
            "语言",
            "主题",
            "深色",
            "快捷键",
            "终端",
            "字号",
            "提示词",
          ],
        },
        {
          key: "models" as SettingsPanel,
          group: t.groupComputer,
          label: t.models,
          Icon: Box,
          keywords: [
            "model",
            "default",
            "api",
            "key",
            "openai",
            "anthropic",
            "gemini",
            "endpoint",
            "context",
            "模型",
            "默认",
            "密钥",
            "接口",
            "连接",
          ],
        },
        {
          key: "agent" as SettingsPanel,
          group: t.groupComputer,
          label: t.localTools,
          Icon: Plug,
          keywords: [
            "cli",
            "codex",
            "pi",
            "acp",
            "external",
            "agent",
            "工具",
            "命令行",
            "外部",
            "智能体",
          ],
        },
        {
          key: "data" as SettingsPanel,
          group: t.groupComputer,
          label: t.dataPrivacy,
          Icon: Database,
          keywords: [
            "storage",
            "export",
            "import",
            "history",
            "reset",
            "folder",
            "version",
            "存储",
            "导出",
            "导入",
            "历史",
            "重置",
            "目录",
            "版本",
          ],
        },
      ] as const,
    [t],
  );

  const filteredItems = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return navItems;
    return navItems.filter(
      (item) =>
        item.label.toLowerCase().includes(term) ||
        item.group.toLowerCase().includes(term) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(term)),
    );
  }, [navItems, query]);

  if (!panel) return null;
  const isAccess = panel === "access";
  const login = !!app.state.account.code;
  const activeItem = navItems.find((item) => item.key === panel);

  const sidebar = !isAccess ? (
    <>
      <div className="settings-search-wrap">
        <div className="settings-search">
          <Search />
          <input
            type="search"
            value={query}
            aria-label={t.searchSettings}
            placeholder={t.searchSettings}
            disabled={login}
            onChange={(e) => {
              const next = e.target.value;
              setQuery(next);
              const term = next.trim().toLowerCase();
              if (!term || busy || login) return;
              const matches = navItems.filter(
                (item) =>
                  item.label.toLowerCase().includes(term) ||
                  item.group.toLowerCase().includes(term) ||
                  item.keywords.some((kw) => kw.toLowerCase().includes(term)),
              );
              if (matches.length > 0 && !matches.some((item) => item.key === panel)) {
                openPanel(matches[0]!.key);
              }
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape" && query) {
                e.preventDefault();
                e.stopPropagation();
                setQuery("");
              }
            }}
          />
          {query && (
            <button
              type="button"
              className="icon small"
              aria-label={t.clear}
              onClick={() => setQuery("")}
            >
              <X />
            </button>
          )}
        </div>
      </div>

      {filteredItems.length === 0 ? (
        <p className="settings-empty">{t.noMatchingSettings}</p>
      ) : (
        <div className="settings-nav">
          {filteredItems.map((item, index) => {
            const Icon = item.Icon;
            const showGroup = filteredItems[index - 1]?.group !== item.group;
            return (
              <div key={item.key} className="settings-nav-item">
                {showGroup && <div className="settings-nav-group">{item.group}</div>}
                <button
                  type="button"
                  className="settings-nav-btn"
                  data-panel={item.key}
                  aria-pressed={panel === item.key}
                  disabled={busy || login}
                  onClick={() => openPanel(item.key)}
                >
                  <Icon />
                  <span>{item.label}</span>
                </button>
              </div>
            );
          })}
        </div>
      )}
    </>
  ) : undefined;

  return (
    <Dialog
      title={isAccess ? t.rights : t.settings}
      sectionTitle={isAccess ? undefined : (activeItem?.label ?? t.settings)}
      closeLabel={t.close}
      sidebar={sidebar}
      close={() => (login ? void app.cancelLogin() : openPanel())}
      compact={isAccess}
      locked={busy && !login}
    >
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
