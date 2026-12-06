// A colour scheme, as Simplesaurus uses one: a colour for each role the
// window has. Scheme files (formats.ts) are read into this, so what a
// format calls its colours stops at its reader, and everything after
// (contrast, the colours made from other colours, the stylesheet's
// variables) is written once, here.
//
// To give the window a new themed colour: add a role, a line in `vars`,
// and the role to each reader.

import { alpha, contrast, mix, parseHex, readable } from "./colour";

export type Variant = "light" | "dark";

/** The roles a scheme gives a colour to. */
export const ROLES = [
  // The window.
  "page", // behind a document's words
  "chrome", // the toolbars
  "canvas", // around the page
  "surface", // menus, cards, boxes
  "raised", // a control on a surface
  "border",
  "text",
  "muted", // secondary words
  "accent",
  "second", // the logo's second colour
  // Meanings.
  "danger",
  "insert", // suggested new text
  "remove", // suggested deletions
  "note", // highlights and comments
  "agent", // an agent's cursor and text
  "warning",
  "info",
  // Code.
  "codeKeyword",
  "codeLiteral",
  "codeComment",
  "codeType",
] as const;
export type Role = (typeof ROLES)[number];

export interface Palette {
  name: string;
  variant: Variant;
  /** "#rrggbb" for every role. */
  colours: Record<Role, string>;
}

/** Contrast that words must have on what is behind them (WCAG AA), and
 *  that fainter marks must have. A scheme that falls short is corrected. */
const WORDS = 4.5;
const MARKS = 3;

/** The stylesheet's variables (style.css `:root`) for a palette. Those
 *  not here (shadows, the window's edge) come from the built-in light or
 *  dark theme, by the palette's variant. */
export function vars(p: Palette): Record<string, string> {
  const c = p.colours;
  const on = (role: Role, bg: string, min = WORDS) => readable(c[role], bg, min);
  const text = on("text", c.page);
  const accent = on("accent", c.page, MARKS);
  const note = parseHex(c.note)!.join(" ");
  const dark = p.variant === "dark";
  return {
    "--page": c.page,
    "--app-bg": c.chrome,
    "--canvas": c.canvas,
    "--band": c.canvas,
    "--surface": c.surface,
    "--surface-2": c.raised,
    "--code-bg": c.surface === c.page ? c.canvas : c.surface,
    "--border": c.border,
    "--text": text,
    "--muted": on("muted", c.page),
    "--faint": on("muted", c.page, MARKS),
    "--hover": alpha(text, 0.08),
    "--scrollbar": alpha(text, 0.3),
    "--scrollbar-hover": alpha(text, 0.5),
    "--accent": accent,
    "--accent-soft": mix(c.page, accent, 0.16),
    "--accent-soft-strong": mix(c.page, accent, 0.4),
    "--on-accent": contrast(c.page, accent) >= contrast(text, accent) ? c.page : text,
    "--logo": accent,
    "--lagoon": c.second,
    "--danger": on("danger", c.page, MARKS),
    "--suggest": on("insert", c.page, MARKS),
    "--suggest-del": on("remove", c.page, MARKS),
    "--note-bg": alpha(c.note, dark ? 0.22 : 0.35),
    "--note-active": alpha(c.note, dark ? 0.45 : 0.6),
    "--ink": note,
    "--stroke-ink": note,
    "--agent": on("agent", c.page, MARKS),
    "--warning": on("warning", c.page, MARKS),
    "--issue-red": on("danger", c.page, MARKS),
    "--issue-blue": on("info", c.page, MARKS),
    "--code-keyword": on("codeKeyword", c.page),
    "--code-literal": on("codeLiteral", c.page),
    "--code-comment": on("codeComment", c.page),
    "--code-type": on("codeType", c.page),
  };
}

/** Where the next launch's first frame finds the scheme (index.html),
 *  before settings are read. */
export const FIRST_FRAME_KEY = "simplesaurus-scheme";

/** The window in a palette's colours; null: in its own again. */
export function applyPalette(root: HTMLElement, p: Palette | null) {
  const was = (root.dataset.schemeVars ?? "").split(" ").filter(Boolean);
  for (const name of was) root.style.removeProperty(name);
  delete root.dataset.schemeVars;
  delete root.dataset.scheme;
  let kept: string | null = null;
  if (p) {
    const all = vars(p);
    for (const [name, value] of Object.entries(all)) root.style.setProperty(name, value);
    root.dataset.schemeVars = Object.keys(all).join(" ");
    root.dataset.scheme = p.name;
    // The rest of the window follows the scheme's light or dark.
    root.dataset.theme = p.variant;
    kept = JSON.stringify({ name: p.name, variant: p.variant, vars: all });
  }
  try {
    if (kept) localStorage.setItem(FIRST_FRAME_KEY, kept);
    else localStorage.removeItem(FIRST_FRAME_KEY);
  } catch {
    /* the first frame is in the built-in colours */
  }
}
