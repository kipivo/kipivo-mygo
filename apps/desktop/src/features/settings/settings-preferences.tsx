import { Cloud, HardDrive, RefreshCw } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { Workspace } from "../../app/controller.js";
import type { LocalePreference } from "../../app/use-preferences.js";
import type { UserSettings } from "../../bindings.gen.js";
import { InfoTip, SettingsGroup, SettingsRow, ThemeThumb } from "./settings-group.js";

export function Appearance({ app }: { app: Workspace }) {
  const { t, state, busy } = app;
  const s = state.settings;
  const idPrefix = useId();
  const [sendKey, setSendKey] = useState(s.sendKey);
  const [expandTools, setExpandTools] = useState(s.expandTools);
  const [terminalShell, setTerminalShell] = useState(s.terminalShell);
  const [terminalFontSize, setTerminalFontSize] = useState(s.terminalFontSize);
  const [customInstructions, setCustomInstructions] = useState(s.customInstructions);
  const [saving, setSaving] = useState(false);

  const latestRef = useRef<UserSettings>(s);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dirtyInstructionsRef = useRef(false);

  useEffect(() => {
    latestRef.current = s;
    setSendKey(s.sendKey);
    setExpandTools(s.expandTools);
    setTerminalShell(s.terminalShell);
    setTerminalFontSize(s.terminalFontSize);
    if (!dirtyInstructionsRef.current) {
      setCustomInstructions(s.customInstructions);
    }
  }, [
    s,
    s.sendKey,
    s.expandTools,
    s.terminalShell,
    s.terminalFontSize,
    s.customInstructions,
    s.updatedAt,
  ]);

  useEffect(
    () => () => {
      if (debounceRef.current) clearTimeout(debounceRef.current);
    },
    [],
  );

  const persist = useCallback(
    async (patch: Partial<UserSettings>) => {
      const next: UserSettings = {
        ...latestRef.current,
        ...patch,
        locale: app.localePref,
        theme: app.theme,
      };
      latestRef.current = next;
      setSaving(true);
      try {
        await app.saveSettings(next);
      } finally {
        setSaving(false);
      }
    },
    [app],
  );

  function schedulePersist(patch: Partial<UserSettings>, delayMs: number) {
    latestRef.current = {
      ...latestRef.current,
      ...patch,
      locale: app.localePref,
      theme: app.theme,
    };
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      dirtyInstructionsRef.current = false;
      void persist({});
    }, delayMs);
  }

  const syncKey = (
    state.settingsSync in t.syncStatus ? state.settingsSync : "local"
  ) as keyof typeof t.syncStatus;
  const charCount = Array.from(customInstructions).length;

  return (
    <div className="settings-sections">
      <SettingsGroup
        title={t.sectionAppearance}
        action={
          <span className="sync-pill" role="status">
            {saving ? (
              <>
                <RefreshCw className="spin" />
                <span>{t.savingPreferences}</span>
              </>
            ) : syncKey === "synced" ? (
              <>
                <Cloud />
                <span>{t.syncStatus.synced}</span>
              </>
            ) : (
              <>
                <HardDrive />
                <span>{t.syncStatus[syncKey]}</span>
              </>
            )}
            {state.account.status === "signedIn" && !saving && (
              <button
                type="button"
                className="icon small"
                aria-label={t.syncNow}
                title={t.syncNow}
                disabled={busy}
                onClick={() => void app.syncSettings()}
              >
                <RefreshCw />
              </button>
            )}
          </span>
        }
      >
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
            }}
          >
            <option value="system">{t.followSystem}</option>
            <option value="zh-CN">简体中文</option>
            <option value="en">English</option>
          </select>
        </SettingsRow>

        <SettingsRow label={t.theme} className="line">
          <div className="segmented theme-cards">
            {(["system", "light", "dark"] as const).map((key) => (
              <button
                type="button"
                key={key}
                disabled={busy}
                aria-pressed={app.theme === key}
                onClick={() => app.setAppearance(key)}
              >
                <ThemeThumb kind={key} />
                <span>{t[key]}</span>
              </button>
            ))}
          </div>
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title={t.sectionWorkspace}>
        <SettingsRow label={t.sendShortcut}>
          <div className="keycap-picker" role="group" aria-label={t.sendShortcut}>
            {(
              [
                ["enter", false],
                ["modEnter", true],
              ] as const
            ).map(([key, withMod]) => (
              <button
                key={key}
                type="button"
                aria-pressed={sendKey === key}
                disabled={busy}
                onClick={() => {
                  setSendKey(key);
                  void persist({ sendKey: key });
                }}
              >
                {withMod && <kbd>⌘</kbd>}
                <kbd>↵</kbd>
                <span>{t.send}</span>
              </button>
            ))}
          </div>
        </SettingsRow>

        <SettingsRow label={t.expandTools}>
          <button
            type="button"
            className="toggle"
            role="switch"
            aria-label={t.expandTools}
            aria-checked={expandTools}
            disabled={busy}
            onClick={() => {
              const next = !expandTools;
              setExpandTools(next);
              void persist({ expandTools: next });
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
              const next = e.target.value;
              setTerminalShell(next);
              void persist({ terminalShell: next });
            }}
          >
            {state.shells.map((opt) => (
              <option key={opt.id || "default"} value={opt.id}>
                {opt.id ? opt.label : t.followSystem}
              </option>
            ))}
          </select>
        </SettingsRow>

        <SettingsRow label={t.terminalFontSize} htmlFor={`${idPrefix}-fontsize`}>
          <code className="term-sample" style={{ fontSize: `${terminalFontSize}px` }}>
            $ kipivo · {terminalFontSize}px
          </code>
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
              const next = Number(e.target.value);
              setTerminalFontSize(next);
              schedulePersist({ terminalFontSize: next }, 280);
            }}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup
        title={
          <span className="group-title-with-tip">
            <span>{t.sectionPersonalization}</span>
            <InfoTip text={t.customInstructionsHint} />
          </span>
        }
        action={<small className="char-counter">{charCount} / 4000</small>}
      >
        <div className="settings-block">
          <textarea
            id={`${idPrefix}-instructions`}
            aria-label={t.customInstructions}
            name="customInstructions"
            rows={3}
            maxLength={4000}
            value={customInstructions}
            disabled={busy}
            placeholder={t.customInstructionsPlaceholder}
            onChange={(e) => {
              const next = e.target.value;
              dirtyInstructionsRef.current = true;
              setCustomInstructions(next);
              schedulePersist({ customInstructions: next }, 650);
            }}
            onBlur={() => {
              if (!dirtyInstructionsRef.current) return;
              if (debounceRef.current) {
                clearTimeout(debounceRef.current);
                debounceRef.current = null;
              }
              dirtyInstructionsRef.current = false;
              void persist({ customInstructions });
            }}
          />
        </div>
      </SettingsGroup>
    </div>
  );
}
