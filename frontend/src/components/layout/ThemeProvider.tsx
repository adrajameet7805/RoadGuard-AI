import { ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "@/lib/api";
import {
  ThemeContext, ThemeContextValue, ThemePreference, THEME_STORAGE_KEY, applyTheme, isPreference,
  readStoredPreference, resolveTheme,
} from "@/hooks/useTheme";

/** Owns the theme for the whole app shell.
 *  - Paints instantly from localStorage (an inline script in index.html does the
 *    same before first paint, so there is no flash of the wrong theme).
 *  - Follows the OS when the preference is "system".
 *  - Saves the choice to the backend (Settings > Theme) so it survives a new
 *    browser; if the backend has a different saved value, it wins on load,
 *    unless the user already changed the theme in this session. */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPref] = useState<ThemePreference>(readStoredPreference);
  const [systemDark, setSystemDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches);
  const touched = useRef(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => setSystemDark(e.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  const theme = resolveTheme(preference, systemDark);

  // Layout effect: the class must change BEFORE children (e.g. charts) read CSS variables.
  useLayoutEffect(() => {
    applyTheme(theme);
    try { localStorage.setItem(THEME_STORAGE_KEY, preference); } catch { /* storage blocked */ }
  }, [theme, preference]);

  useEffect(() => {
    api.get<{ values: { theme?: string } }>("/api/config")
      .then((c) => {
        const saved = c.values.theme;
        if (!touched.current && isPreference(saved)) setPref(saved);
      })
      .catch(() => { /* backend offline: the local choice keeps working */ });
  }, []);

  const setPreference = useCallback((p: ThemePreference) => {
    touched.current = true;
    setPref(p);
    api.put("/api/config", { theme: p }).catch(() => { /* saved locally; backend sync is best-effort */ });
  }, []);

  const value = useMemo<ThemeContextValue>(() => ({
    preference, theme, setPreference,
    setTheme: (t) => setPreference(t),
    toggleTheme: () => setPreference(theme === "dark" ? "light" : "dark"),
  }), [preference, theme, setPreference]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}
