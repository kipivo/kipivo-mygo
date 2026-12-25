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
import {
  Button,
  LoadingForm,
  Select,
  SettingsGroup,
  SettingsItemRow,
  Spinner,
  StatusBanner,
  Switch,
  TextArea,
  useTheme,
} from "@kipivo/ui";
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

  return (
    <form onSubmit={save}>
      <p className="mb-3 text-xs leading-relaxed text-secondary">{t("account.preferencesIntro")}</p>

      {loadError && (
        <p role="alert" className="mb-3 text-sm text-destructive">
          {t(`error.${loadError}`)}
        </p>
      )}

      <SettingsGroup title={t("console.sectionAppearance")}>
        <SettingsItemRow label={t("account.languageLabel")}>
          <Select
            name="locale"
            size="sm"
            aria-label={t("account.languageLabel")}
            value={locale}
            disabled={pending}
            className="w-full sm:w-52"
            options={[
              { value: "system", label: t("account.languageSystem") },
              { value: "en", label: "English" },
              { value: "zh-CN", label: "简体中文" },
            ]}
            onChange={(value) => {
              setLocale(value === "en" || value === "zh-CN" ? value : "system");
              setNotice(null);
            }}
          />
        </SettingsItemRow>

        <SettingsItemRow label={t("account.themeLabel")}>
          <Select
            name="theme"
            size="sm"
            aria-label={t("account.themeLabel")}
            value={theme}
            disabled={pending}
            className="w-full sm:w-52"
            options={[
              { value: "system", label: t("account.themeSystem") },
              { value: "light", label: t("account.themeLight") },
              { value: "dark", label: t("account.themeDark") },
            ]}
            onChange={(value) => {
              setThemePref(value === "light" || value === "dark" ? value : "system");
              setNotice(null);
            }}
          />
        </SettingsItemRow>
      </SettingsGroup>

      <SettingsGroup title={t("console.sectionWorkspace")}>
        <SettingsItemRow label={t("account.sendKeyLabel")}>
          <Select
            name="sendKey"
            size="sm"
            aria-label={t("account.sendKeyLabel")}
            value={sendKey}
            disabled={pending}
            className="w-full sm:w-64"
            options={[
              { value: "enter", label: t("account.sendKeyEnter") },
              { value: "modEnter", label: t("account.sendKeyModEnter") },
            ]}
            onChange={(value) => {
              setSendKey(value === "modEnter" ? "modEnter" : "enter");
              setNotice(null);
            }}
          />
        </SettingsItemRow>

        <SettingsItemRow
          label={t("account.expandToolsLabel")}
          description={t("account.expandToolsHint")}
        >
          <Switch
            name="expandTools"
            aria-label={t("account.expandToolsLabel")}
            checked={expandTools}
            disabled={pending}
            onChange={(event) => {
              setExpandTools(event.currentTarget.checked);
              setNotice(null);
            }}
          />
        </SettingsItemRow>

        <SettingsItemRow label={`${t("account.terminalFontSizeLabel")} (${terminalFontSize}px)`}>
          <input
            name="terminalFontSize"
            aria-label={t("account.terminalFontSizeLabel")}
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
            className="h-8 w-full accent-ink sm:w-44"
          />
        </SettingsItemRow>
      </SettingsGroup>

      <SettingsGroup title={t("console.sectionPersonalization")}>
        <div className="p-4">
          <TextArea
            name="customInstructions"
            label={t("account.customInstructionsLabel")}
            hint={t("account.customInstructionsHint")}
            minRows={3}
            maxRows={8}
            maxLength={4000}
            counter
            value={customInstructions}
            disabled={pending}
            placeholder={t("account.customInstructionsPlaceholder")}
            onChange={(event) => {
              setCustomInstructions(event.currentTarget.value);
              setNotice(null);
            }}
          />
        </div>

        <SettingsItemRow
          label={
            preferences?.updatedAt
              ? t("account.preferencesSyncedAt", {
                  date: formatSessionDate(preferences.updatedAt, currentLocale),
                })
              : t("account.preferencesNotSynced")
          }
        >
          <button
            type="button"
            className="inline-flex h-8.5 cursor-pointer items-center justify-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-xs font-medium text-secondary transition-colors hover:bg-hover hover:text-ink disabled:opacity-50"
            disabled={pending}
            aria-busy={pendingAction === "reset" || undefined}
            onClick={() => void reset()}
          >
            {pendingAction === "reset" && <Spinner size={12} />}
            <span>{t("account.resetPreferences")}</span>
          </button>
          <Button
            type="submit"
            size="sm"
            className="h-8.5 rounded-lg px-4 text-xs"
            loading={pendingAction === "save"}
            disabled={pending}
          >
            {t("account.savePreferences")}
          </Button>
        </SettingsItemRow>
      </SettingsGroup>

      {error && (
        <StatusBanner tone="error" className="mt-3">
          {t(`error.${error}`)}
        </StatusBanner>
      )}
      {notice && (
        <StatusBanner tone="success" className="mt-3">
          {notice === "saved" ? t("account.preferencesSaved") : t("account.preferencesReset")}
        </StatusBanner>
      )}
    </form>
  );
}
