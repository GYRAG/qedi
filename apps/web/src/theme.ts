// Light and dark. A first visit follows the system (prefers-color-scheme) and keeps following it; once the
// visitor picks a theme with the switch, that choice is stored and wins over the system from then on.
// index.html applies the same rule before the first frame (THEME_KEY there must match), so a reload never
// flashes the other theme. The bank console stays light: it has no switch of its own.

import { useSyncExternalStore } from "react";

export type Theme = "light" | "dark";

/** localStorage key for a theme the visitor picked themself. index.html reads the same key. */
export const THEME_KEY = "qedi.theme";

/** The browser chrome colour per theme: the page background (--q-paper). */
export const THEME_COLOR: Record<Theme, string> = { light: "#f8f8f3", dark: "#0c1030" };

/** The theme to show: a stored choice if there is a valid one, otherwise the system's preference. */
export function resolveTheme(stored: string | null | undefined, systemDark: boolean): Theme {
  if (stored === "light" || stored === "dark") return stored;
  return systemDark ? "dark" : "light";
}

const listeners = new Set<() => void>();
let current: Theme = "light";

function storedChoice(): string | null {
  try {
    return localStorage.getItem(THEME_KEY);
  } catch {
    return null; // storage blocked: the theme still works for this visit
  }
}

function apply(theme: Theme) {
  current = theme;
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", THEME_COLOR[theme]);
  for (const listener of listeners) listener();
}

/** Starts following the system and other tabs. Call once, before rendering. */
export function startTheme() {
  const system = window.matchMedia("(prefers-color-scheme: dark)");
  apply(resolveTheme(storedChoice(), system.matches));
  // The system changes only matter while the visitor hasn't chosen.
  system.addEventListener("change", (e) => apply(resolveTheme(storedChoice(), e.matches)));
  // A choice made in another tab follows here too.
  window.addEventListener("storage", (e) => {
    if (e.key === THEME_KEY || e.key === null) apply(resolveTheme(storedChoice(), system.matches));
  });
}

/** The visitor's own choice: stored, and applied at once. */
export function chooseTheme(theme: Theme) {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // storage blocked: apply for this visit only
  }
  apply(theme);
}

export function useTheme(): Theme {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => current,
    () => current, // rendered outside a browser (tests): the light default until startTheme runs
  );
}
