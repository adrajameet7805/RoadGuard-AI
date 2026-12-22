import { createContext, useContext } from "react";

/** The user's CHOICE is dark | light | system. What is actually painted is
 * always dark or light ("resolved"). Dark is the default (dark-first design). */
export type ThemePreference = "dark" | "light" | "system";
export type ResolvedTheme = "dark" | "light";

export const THEME_STORAGE_KEY = "roadguard-theme";
export const THEME_COLORS: Record<ResolvedTheme, string> = { dark: "#080D18", light: "#F4F6FA" };

export function isPreference(v: unknown): v is ThemePreference {
  return v === "dark" || v === "light" || v === "system";
}

export function readStoredPreference(): ThemePreference {
  try {
    const v = localStorage.getItem(THEME_STORAGE_KEY);
    if (isPreference(v)) return v;
  } catch { /* storage blocked: fall through */ }
  return "dark";
}

export function resolveTheme(pref: ThemePreference, systemDark: boolean): ResolvedTheme {
  return pref === "system" ? (systemDark ? "dark" : "light") : pref;
}

export function applyTheme(theme: ResolvedTheme): void {
  const root = document.documentElement;
  root.classList.remove("dark", "light");
  root.classList.add(theme);
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLORS[theme]);
}

export interface ThemeContextValue {
  preference: ThemePreference;
  /** What is actually shown. */
  theme: ResolvedTheme;
  setPreference: (p: ThemePreference) => void;
  /** Back-compat for existing callers (Settings page): sets an explicit theme. */
  setTheme: (t: ResolvedTheme) => void;
  toggleTheme: () => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useTheme must be used inside <ThemeProvider>");
  return ctx;
}
