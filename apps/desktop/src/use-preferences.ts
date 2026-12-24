import { useState, useEffect } from "react";
import { labels, localeFor, preferred, savePreference, type Locale, type Theme } from "./i18n.js";

export function usePreferences() {
  const [locale, setLanguage] = useState<Locale>(() =>
    localeFor(preferred("locale"), navigator.language),
  );
  const [theme, setAppearance] = useState<Theme>(() => {
    const saved = preferred("theme");
    return saved === "dark" || saved === "light" ? saved : "system";
  });
  useEffect(() => {
    document.documentElement.lang = locale;
    savePreference("locale", locale);
  }, [locale]);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    savePreference("theme", theme);
  }, [theme]);
  return { locale, theme, setLanguage, setAppearance, t: labels(locale) };
}
