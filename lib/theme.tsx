"use client";

import * as React from "react";

export type Theme = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

// Exportada para o teste reusar em vez de duplicar o literal — duplicar
// acionaria `tests/unit/branding.test.ts` (a mesma marca hardcoded, fora da …
export const STORAGE_KEY = "deskcomm-theme";

type ThemeContextValue = {
  /** User preference: light, dark, or system. */
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  toggle: () => void;
};

const ThemeContext = React.createContext<ThemeContextValue | null>(null);

function readStoredTheme(): Theme {
  if (typeof window === "undefined") return "system";
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === "light" || v === "dark" || v === "system") return v;
  } catch {
    // localStorage indisponível (modo privado, sandbox) — segue com default.
  }
  return "system";
}

function getSystemTheme(): ResolvedTheme {
  if (typeof window === "undefined") return "light";
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function applyTheme(resolved: ResolvedTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.setAttribute("data-theme", resolved);
}

type Listener = () => void;
const listenersOfTheme = new Set<Listener>();
let themeInCache: Theme | null = null;

function getThemeSnapshot(): Theme {
  if (themeInCache === null) themeInCache = readStoredTheme();
  return themeInCache;
}
function getThemeSnapshotOfServer(): Theme {
  return "system";
}
function enrollInTheme(listener: Listener): () => void {
  listenersOfTheme.add(listener);
  return () => listenersOfTheme.delete(listener);
}
function saveTheme(next: Theme) {
  themeInCache = next;
  try {
    window.localStorage.setItem(STORAGE_KEY, next);
  } catch {
    // Persistência opcional — falha silenciosamente.
  }
  listenersOfTheme.forEach((listenerLocal) => listenerLocal());
}

const listenersOfSystem = new Set<Listener>();
let systemInCache: ResolvedTheme | null = null;

function getSystemSnapshot(): ResolvedTheme {
  if (systemInCache === null) systemInCache = getSystemTheme();
  return systemInCache;
}
function getSystemSnapshotOfServer(): ResolvedTheme {
  return "light";
}
function enrollInSystem(listenerLocal2: Listener): () => void {
  if (listenersOfSystem.size === 0 && typeof window !== "undefined") {
    const mql = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = (e: MediaQueryListEvent) => {
      systemInCache = e.matches ? "dark" : "light";
      listenersOfSystem.forEach((o) => o());
    };
    mql.addEventListener("change", onChange);
  }
  listenersOfSystem.add(listenerLocal2);
  return () => listenersOfSystem.delete(listenerLocal2);
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const theme = React.useSyncExternalStore(enrollInTheme, getThemeSnapshot, getThemeSnapshotOfServer);
  const systemTheme = React.useSyncExternalStore(
    enrollInSystem,
    getSystemSnapshot,
    getSystemSnapshotOfServer,
  );

  const resolvedTheme: ResolvedTheme = theme === "system" ? systemTheme : theme;

  React.useEffect(() => {
    applyTheme(resolvedTheme);
  }, [resolvedTheme]);

  const setTheme = React.useCallback((next: Theme) => {
    saveTheme(next);
  }, []);

  const toggle = React.useCallback(() => {
    const current = getThemeSnapshot();
    const resolvedCurrent = current === "system" ? getSystemSnapshot() : current;
    saveTheme(resolvedCurrent === "dark" ? "light" : "dark");
  }, []);

  const value = React.useMemo<ThemeContextValue>(
    () => ({ theme, resolvedTheme, setTheme, toggle }),
    [theme, resolvedTheme, setTheme, toggle],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = React.useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within <ThemeProvider>");
  }
  return ctx;
}
