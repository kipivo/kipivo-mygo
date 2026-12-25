import { Monitor, Moon, RefreshCw, Sun } from "lucide-react";
import { useEffect, useId, useState, type FormEvent } from "react";
import type { Workspace } from "../../app/controller.js";
import type { LocalePreference } from "../../app/use-preferences.js";
import type { UserSettings } from "../../bindings.gen.js";
import { SettingsGroup, SettingsRow } from "./settings-group.js";

export function Appearance({ app }: { app: Workspace }) {
  const { t, state, busy } = app;
  const s = state.settings;
  const idPrefix = useId();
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
    <form className="settings-sections" onSubmit={(e) => void saveAll(e)}>
      <SettingsGroup title={t.sectionAppearance}>
        <SettingsRow label={t.language} htmlFor={`${idPrefix}-lang`} className="line">
          <select
            id={`${idPrefix}-lang`}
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
        </SettingsRow>

        <SettingsRow label={t.theme} className="line">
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
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t.sectionWorkspace}>
        <SettingsRow label={t.defaultModel} htmlFor={`${idPrefix}-source`}>
          <select
            id={`${idPrefix}-source`}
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
        </SettingsRow>

        <SettingsRow label={t.sendShortcut} htmlFor={`${idPrefix}-sendkey`}>
          <select
            id={`${idPrefix}-sendkey`}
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
        </SettingsRow>

        <SettingsRow label={t.expandTools} description={t.expandToolsHint}>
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
        </SettingsRow>

        <SettingsRow label={t.terminalShell} htmlFor={`${idPrefix}-shell`}>
          <select
            id={`${idPrefix}-shell`}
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
        </SettingsRow>

        <SettingsRow
          label={`${t.terminalFontSize} · ${terminalFontSize}px`}
          htmlFor={`${idPrefix}-fontsize`}
        >
          <input
            id={`${idPrefix}-fontsize`}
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
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t.sectionPersonalization}>
        <div className="settings-block">
          <div className="label-row">
            <label htmlFor={`${idPrefix}-instructions`} className="settings-row-label">
              {t.customInstructions}
            </label>
            <small>{charCount} / 4000</small>
          </div>
          <textarea
            id={`${idPrefix}-instructions`}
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
          <p className="footnote">{t.customInstructionsHint}</p>
        </div>

        <SettingsRow
          label={t.syncStatus[syncKey]}
          description={savedNotice ? t.preferencesSaved : undefined}
        >
          {savedNotice && (
            <span role="status" className="sr-only">
              {t.preferencesSaved}
            </span>
          )}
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
        </SettingsRow>
      </SettingsGroup>
    </form>
  );
}
