// Light or dark. The window always says which it is showing, as
// `data-theme` on the root, so the stylesheet has one block of dark
// colours and never asks the system itself. Three things decide it, the
// later over the earlier: the system, the Theme setting, a colour scheme
// (palette.ts, which sets it to the scheme's own).
//
// index.html does the same before the first frame, from what is kept here.

import type { Variant } from "./palette";

export type ThemeChoice = "system" | Variant;

/** Where the next launch's first frame finds the Theme setting. */
export const THEME_KEY = "simplesaurus-theme";

const system = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: dark)") : null;

/** What a Theme setting shows as. */
export const shownTheme = (choice: ThemeChoice, systemDark = !!system?.matches): Variant => (choice === "system" ? (systemDark ? "dark" : "light") : choice);

/** The window in the Theme setting's light or dark. */
export function applyTheme(root: HTMLElement, choice: ThemeChoice) {
  root.dataset.theme = shownTheme(choice);
  try {
    localStorage.setItem(THEME_KEY, choice);
  } catch {
    /* the first frame follows the system's theme */
  }
}

/** Call `fn` when the system changes between light and dark. */
export const onSystemTheme = (fn: () => void) => system?.addEventListener("change", fn);
