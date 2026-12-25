import type {
  LocalePreference,
  SendKeyPreference,
  ThemePreference,
  UserPreferences,
} from "@kipivo/contract/api";
import {
  type AccountError,
  useLocale,
  usePreferences as useWebLocalePreferences,
  useTranslations,
} from "@kipivo/i18n/web";
import { Button, LoadingForm, Spinner, StatusBanner, useTheme } from "@kipivo/ui";
import { useEffect, useState, type SubmitEvent } from "react";
import { api } from "./api.js";
import { formatSessionDate } from "./session-utils.js";

interface PreferencesSectionProps {
  preferences: UserPreferences | null;
  loading: boolean;
  loadError: AccountError | null;
  onUpdated: (next: UserPreferences) => void;
}

export function PreferencesSection({
  preferences,
  loading,
  loadError,
  onUpdated,
}: PreferencesSectionProps) {
  const t = useTranslations("common");
  const { locale: currentLocale } = useLocale();
  const webPreferences = useWebLocalePreferences();
  const { setTheme } = useTheme();

  const [locale, setLocale] = useState<LocalePreference>(preferences?.locale ?? "system");
  const [theme, setThemePref] = useState<ThemePreference>(preferences?.theme ?? "system");
  const [sendKey, setSendKey] = useState<SendKeyPreference>(preferences?.sendKey ?? "enter");
  const [expandTools, setExpandTools] = useState<boolean>(preferences?.expandTools ?? false);
  const [terminalFontSize, setTerminalFontSize] = useState<number>(
    preferences?.terminalFontSize ?? 12,
  );
  const [customInstructions, setCustomInstructions] = useState<string>(
    preferences?.customInstructions ?? "",
  );
  const [pendingAction, setPendingAction] = useState<"save" | "reset" | null>(null);
  const [notice, setNotice] = useState<"saved" | "reset" | null>(null);
  const [error, setError] = useState<AccountError | null>(null);
  const pending = pendingAction !== null;

  useEffect(() => {
    if (!preferences) return;
    setLocale(preferences.locale);
    setThemePref(preferences.theme);
    setSendKey(preferences.sendKey);
    setExpandTools(preferences.expandTools);
    setTerminalFontSize(preferences.terminalFontSize);
    setCustomInstructions(preferences.customInstructions);
  }, [preferences]);

  function applyLocalUI(next: UserPreferences) {
    if (next.locale === "en" || next.locale === "zh-CN") {
      webPreferences.language.onChange(next.locale);
    }
    setTheme(next.theme);
  }

  async function save(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    setPendingAction("save");
    setError(null);
    setNotice(null);
    try {
      const updated = await api.preferences.update({
        locale,
        theme,
        sendKey,
        expandTools,
        terminalFontSize,
        customInstructions,
      });
      onUpdated(updated);
      applyLocalUI(updated);
      setNotice("saved");
    } catch {
      setError("preferencesSave");
    } finally {
      setPendingAction(null);
    }
  }

  async function reset() {
    setPendingAction("reset");
    setError(null);
    setNotice(null);
    try {
      const updated = await api.preferences.reset();
      onUpdated(updated);
      applyLocalUI(updated);
      setNotice("reset");
    } catch {
      setError("preferencesSave");
    } finally {
      setPendingAction(null);
    }
  }

  if (loading && !preferences) {
    return <LoadingForm label={t("console.loading")} fields={4} withTextarea />;
  }

  const charCount = Array.from(customInstructions).length;

  return (
    <form className="grid gap-4" onSubmit={save}>
      <p className="text-xs leading-relaxed text-secondary">{t("account.preferencesIntro")}</p>

      {loadError && (
        <p role="alert" className="text-sm text-destructive">
          {t(`error.${loadError}`)}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-medium text-secondary">
          <span>{t("account.languageLabel")}</span>
          <select
            name="locale"
            value={locale}
            disabled={pending}
            onChange={(event) => {
              const value = event.target.value;
              setLocale(value === "en" || value === "zh-CN" ? value : "system");
              setNotice(null);
            }}
            className="h-9.5 w-full rounded-xl border border-input bg-canvas px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <option value="system">{t("account.languageSystem")}</option>
            <option value="en">English</option>
            <option value="zh-CN">简体中文</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-secondary">
          <span>{t("account.themeLabel")}</span>
          <select
            name="theme"
            value={theme}
            disabled={pending}
            onChange={(event) => {
              const value = event.target.value;
              setThemePref(value === "light" || value === "dark" ? value : "system");
              setNotice(null);
            }}
            className="h-9.5 w-full rounded-xl border border-input bg-canvas px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <option value="system">{t("account.themeSystem")}</option>
            <option value="light">{t("account.themeLight")}</option>
            <option value="dark">{t("account.themeDark")}</option>
          </select>
        </label>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="grid gap-1.5 text-xs font-medium text-secondary">
          <span>{t("account.sendKeyLabel")}</span>
          <select
            name="sendKey"
            value={sendKey}
            disabled={pending}
            onChange={(event) => {
              setSendKey(event.target.value === "modEnter" ? "modEnter" : "enter");
              setNotice(null);
            }}
            className="h-9.5 w-full rounded-xl border border-input bg-canvas px-3 text-sm text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <option value="enter">{t("account.sendKeyEnter")}</option>
            <option value="modEnter">{t("account.sendKeyModEnter")}</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-xs font-medium text-secondary">
          <span>
            {t("account.terminalFontSizeLabel")} ({terminalFontSize}px)
          </span>
          <input
            name="terminalFontSize"
            type="range"
            min={10}
            max={24}
            step={1}
            value={terminalFontSize}
            disabled={pending}
            onChange={(event) => {
              setTerminalFontSize(Number(event.target.value));
              setNotice(null);
            }}
            className="h-9.5 w-full accent-ink"
          />
        </label>
      </div>

      <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-line bg-canvas/60 px-3.5 py-2.5 text-sm">
        <input
          name="expandTools"
          type="checkbox"
          checked={expandTools}
          disabled={pending}
          onChange={(event) => {
            setExpandTools(event.target.checked);
            setNotice(null);
          }}
          className="mt-0.5 size-4 shrink-0 rounded border-input accent-ink"
        />
        <span className="grid gap-0.5">
          <span className="text-sm font-medium text-ink">{t("account.expandToolsLabel")}</span>
          <span className="text-xs text-secondary">{t("account.expandToolsHint")}</span>
        </span>
      </label>

      <label className="grid gap-1.5 text-xs font-medium text-secondary">
        <span className="flex items-center justify-between gap-2">
          <span>{t("account.customInstructionsLabel")}</span>
          <span className="font-mono tabular-nums">{charCount} / 4000</span>
        </span>
        <textarea
          name="customInstructions"
          rows={3}
          maxLength={4000}
          value={customInstructions}
          disabled={pending}
          placeholder={t("account.customInstructionsPlaceholder")}
          onChange={(event) => {
            setCustomInstructions(event.target.value);
            setNotice(null);
          }}
          className="w-full resize-y rounded-xl border border-input bg-canvas px-3 py-2 text-sm text-ink placeholder:text-secondary/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        />
        <span className="text-[11px] font-normal leading-relaxed text-secondary">
          {t("account.customInstructionsHint")}
        </span>
      </label>

      {error && <StatusBanner tone="error">{t(`error.${error}`)}</StatusBanner>}
      {notice && (
        <StatusBanner tone="success">
          {notice === "saved" ? t("account.preferencesSaved") : t("account.preferencesReset")}
        </StatusBanner>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
        <span className="text-xs text-secondary">
          {preferences?.updatedAt
            ? t("account.preferencesSyncedAt", {
                date: formatSessionDate(preferences.updatedAt, currentLocale),
              })
            : t("account.preferencesNotSynced")}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn-ghost-sm h-9 px-3 text-xs"
            disabled={pending}
            aria-busy={pendingAction === "reset" || undefined}
            onClick={() => void reset()}
          >
            {pendingAction === "reset" && <Spinner size={12} />}
            <span>{t("account.resetPreferences")}</span>
          </button>
          <Button
            type="submit"
            className="h-9 px-4 text-sm"
            loading={pendingAction === "save"}
            disabled={pending}
          >
            {t("account.savePreferences")}
          </Button>
        </div>
      </div>
    </form>
  );
}
