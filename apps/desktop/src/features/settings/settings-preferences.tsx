import { Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import { useEffect, useState, type FormEvent } from "react";
import type { Workspace } from "../../app/controller.js";
import type { LocalePreference } from "../../app/use-preferences.js";
import type { UserSettings } from "../../bindings.gen.js";

export function Appearance({ app }: { app: Workspace }) {
  const { t, state, busy } = app;
  const s = state.settings;
  const [defaultSource, setDefaultSource] = useState(s.defaultSource);
  const [sendKey, setSendKey] = useState(s.sendKey);
  const [expandTools, setExpandTools] = useState(s.expandTools);
  const [terminalShell, setTerminalShell] = useState(s.terminalShell);
  const [terminalFontSize, setTerminalFontSize] = useState(s.terminalFontSize);
  const [customInstructions, setCustomInstructions] = useState(s.customInstructions);
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    setDefaultSource(s.defaultSource);
    setSendKey(s.sendKey);
    setExpandTools(s.expandTools);
    setTerminalShell(s.terminalShell);
    setTerminalFontSize(s.terminalFontSize);
    setCustomInstructions(s.customInstructions);
  }, [
    s.defaultSource,
    s.sendKey,
    s.expandTools,
    s.terminalShell,
    s.terminalFontSize,
    s.customInstructions,
    s.updatedAt,
  ]);

  const sourceOptions = state.profiles.map((p) => ({
    id: p.id,
    label: `${p.name} · ${p.model}`,
  }));
  if (state.codex) sourceOptions.push({ id: "codex", label: `Codex CLI · ${state.codex}` });
  if (state.pi) sourceOptions.push({ id: "pi", label: `Pi CLI · ${state.pi}` });
  if (state.external) sourceOptions.push({ id: "acp", label: `${state.external} · ACP` });

  async function saveAll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavedNotice(false);
    const next: UserSettings = {
      ...state.settings,
      locale: app.localePref,
      theme: app.theme,
      defaultSource,
      sendKey,
      expandTools,
      terminalShell,
      terminalFontSize,
      customInstructions,
    };
    const ok = await app.saveSettings(next);
    if (ok) setSavedNotice(true);
  }

  const syncKey = (
    state.settingsSync in t.syncStatus ? state.settingsSync : "local"
  ) as keyof typeof t.syncStatus;
  const charCount = Array.from(customInstructions).length;

  return (
    <form className="stack" onSubmit={(e) => void saveAll(e)}>
      <div className="line">
        <strong>{t.language}</strong>
        <select
          aria-label={t.language}
          value={app.localePref}
          disabled={busy}
          onChange={(e) => {
            const val = e.target.value;
            const next: LocalePreference = val === "en" || val === "zh-CN" ? val : "system";
            app.setLanguage(next);
            setSavedNotice(false);
          }}
        >
          <option value="system">{t.followSystem}</option>
          <option value="zh-CN">简体中文</option>
          <option value="en">English</option>
        </select>
      </div>
      <div className="line">
        <strong>{t.theme}</strong>
        <div className="segmented">
          {(
            [
              ["system", Monitor],
              ["light", Sun],
              ["dark", Moon],
            ] as const
          ).map(([key, Icon]) => (
            <button
              type="button"
              key={key}
              disabled={busy}
              aria-pressed={app.theme === key}
              onClick={() => {
                app.setAppearance(key);
                setSavedNotice(false);
              }}
            >
              <Icon />
              {t[key]}
            </button>
          ))}
        </div>
      </div>

      <div className="pref-divider" />

      <div className="form-pair">
        <label>
          {t.defaultModel}
          <select
            name="defaultSource"
            value={defaultSource}
            disabled={busy}
            onChange={(e) => {
              setDefaultSource(e.target.value);
              setSavedNotice(false);
            }}
          >
            <option value="">{t.autoModel}</option>
            {sourceOptions.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t.sendShortcut}
          <select
            name="sendKey"
            value={sendKey}
            disabled={busy}
            onChange={(e) => {
              setSendKey(e.target.value === "modEnter" ? "modEnter" : "enter");
              setSavedNotice(false);
            }}
          >
            <option value="enter">{t.sendEnter}</option>
            <option value="modEnter">{t.sendModEnter}</option>
          </select>
        </label>
      </div>

      <div className="access-row pref-toggle">
        <div>
          <strong>{t.expandTools}</strong>
          <p>{t.expandToolsHint}</p>
        </div>
        <button
          type="button"
          className="toggle"
          role="switch"
          aria-label={t.expandTools}
          aria-checked={expandTools}
          disabled={busy}
          onClick={() => {
            setExpandTools(!expandTools);
            setSavedNotice(false);
          }}
        >
          <span />
        </button>
      </div>

      <div className="form-pair">
        <label>
          {t.terminalShell}
          <select
            name="terminalShell"
            value={terminalShell}
            disabled={busy}
            onChange={(e) => {
              setTerminalShell(e.target.value);
              setSavedNotice(false);
            }}
          >
            {state.shells.map((opt) => (
              <option key={opt.id || "default"} value={opt.id}>
                {opt.id ? opt.label : t.followSystem}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>
            {t.terminalFontSize} · {terminalFontSize}px
          </span>
          <input
            type="range"
            name="terminalFontSize"
            min={10}
            max={24}
            step={1}
            value={terminalFontSize}
            disabled={busy}
            onChange={(e) => {
              setTerminalFontSize(Number(e.target.value));
              setSavedNotice(false);
            }}
          />
        </label>
      </div>

      <label>
        <span className="label-row">
          <span>{t.customInstructions}</span>
          <small>{charCount} / 4000</small>
        </span>
        <textarea
          name="customInstructions"
          rows={3}
          maxLength={4000}
          value={customInstructions}
          disabled={busy}
          placeholder={t.customInstructionsPlaceholder}
          onChange={(e) => {
            setCustomInstructions(e.target.value);
            setSavedNotice(false);
          }}
        />
      </label>
      <p className="footnote">{t.customInstructionsHint}</p>

      <div className="sync-bar">
        <span className="footnote">{t.syncStatus[syncKey]}</span>
        <div className="buttons">
          {state.account.status === "signedIn" && (
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void app.syncSettings()}
            >
              <RefreshCw />
              {t.syncNow}
            </button>
          )}
          <button type="submit" className="primary" disabled={busy}>
            {t.savePreferences}
          </button>
        </div>
      </div>
      {savedNotice && (
        <p role="status" className="footnote">
          {t.preferencesSaved}
        </p>
      )}
    </form>
  );
}
