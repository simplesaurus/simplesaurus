// VS Code colour themes: a JSON file (comments and trailing commas
// allowed) with `colors`, the workbench's colours by name
// ("editor.background"), and `tokenColors`, the colours of code by
// TextMate scope ("keyword", "comment"). A theme names hundreds of
// colours and leaves any of them out; each role here takes the first of a
// few that mean nearly the same, and one made from the page and the words
// where the theme has none of them.
//
// Read from the file alone: a theme that only `include`s another file has
// its colours there, and that file is the one to add.

import { luminance, mix, parseHex, toHex, type Rgb } from "./colour";
import type { Palette, Role, Variant } from "./palette";

/** JSON with // and block comments and trailing commas, as VS Code writes. */
export function parseJsonc(text: string): unknown {
  let out = "";
  for (let i = 0; i < text.length; ) {
    const ch = text[i]!;
    if (ch === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === "\\" ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (ch === "/" && text[i + 1] === "/") {
      while (i < text.length && text[i] !== "\n") i++;
    } else if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end < 0 ? text.length : end + 2;
    } else {
      out += ch;
      i++;
    }
  }
  // (Outside strings only: a string's text was copied whole above, but a
  // comma before a bracket inside one is rare enough in a theme to leave.)
  return JSON.parse(out.replace(/,(\s*[}\]])/g, "$1")) as unknown;
}

/** A VS Code colour ("#rgb", "#rgba", "#rrggbb", "#rrggbbaa") over `under`:
 *  what shows where it is see-through. Null if it isn't a colour. */
function colourOver(value: unknown, under: string | null): string | null {
  if (typeof value !== "string") return null;
  const m = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(value.trim());
  const digits = m?.[1];
  if (!digits) return null;
  const long = digits.length <= 4 ? [...digits].map((c) => c + c).join("") : digits;
  const rgb = parseHex(long.slice(0, 6));
  if (!rgb) return null;
  const a = long.length === 8 ? parseInt(long.slice(6), 16) / 255 : 1;
  if (a >= 1) return toHex(rgb);
  // Mostly see-through with nothing known under it: not a colour to use.
  if (!under) return a >= 0.5 ? toHex(rgb) : null;
  const u = parseHex(under)!;
  return toHex(rgb.map((v, i) => v * a + u[i]! * (1 - a)) as Rgb);
}

/** The workbench colours each role takes, the first the theme has. */
const ROLE_KEYS: Record<Exclude<Role, "page" | "text" | `code${string}`>, string[]> = {
  chrome: ["titleBar.activeBackground", "activityBar.background", "sideBar.background"],
  canvas: ["sideBar.background", "editorGroupHeader.tabsBackground", "panel.background"],
  surface: ["editorWidget.background", "menu.background", "dropdown.background", "sideBar.background"],
  raised: ["input.background", "button.secondaryBackground", "list.hoverBackground", "dropdown.background"],
  border: ["panel.border", "editorGroup.border", "sideBar.border", "input.border", "contrastBorder", "editorIndentGuide.background1"],
  muted: ["descriptionForeground", "editorLineNumber.foreground", "tab.inactiveForeground", "disabledForeground"],
  accent: ["button.background", "focusBorder", "textLink.foreground", "activityBarBadge.background", "progressBar.background"],
  second: ["textLink.activeForeground", "terminal.ansiCyan", "textLink.foreground"],
  danger: ["errorForeground", "editorError.foreground", "terminal.ansiRed"],
  insert: ["gitDecoration.addedResourceForeground", "editorGutter.addedBackground", "terminal.ansiGreen"],
  remove: ["gitDecoration.deletedResourceForeground", "editorGutter.deletedBackground", "terminal.ansiRed"],
  note: ["terminal.ansiYellow", "editorWarning.foreground", "list.warningForeground"],
  agent: ["terminal.ansiMagenta", "terminal.ansiBrightMagenta", "symbolIcon.classForeground"],
  warning: ["editorWarning.foreground", "list.warningForeground", "terminal.ansiYellow"],
  info: ["editorInfo.foreground", "terminal.ansiBlue", "textLink.foreground"],
};

/** The scopes each kind of code is coloured by, the first the theme colours. */
const CODE_SCOPES: Record<Extract<Role, `code${string}`>, string[]> = {
  codeKeyword: ["keyword", "keyword.control", "storage", "storage.type"],
  codeLiteral: ["string", "constant.numeric", "constant"],
  codeComment: ["comment"],
  codeType: ["entity.name.type", "support.type", "entity.name.class", "entity.name.function"],
};

/** What stands in for a role the theme gives no colour: made from the page
 *  and its words, or a plain colour of that meaning. */
function standIn(role: Role, page: string, text: string, got: Partial<Record<Role, string>>, variant: Variant): string {
  const plain = variant === "dark" ? { red: "#f14c4c", green: "#73c991", yellow: "#cca700", blue: "#3794ff", purple: "#c586c0" } : { red: "#c72e0f", green: "#2d7d46", yellow: "#946200", blue: "#005fb8", purple: "#8250a8" };
  switch (role) {
    case "chrome": return page;
    case "canvas": return mix(page, text, 0.05);
    case "surface": return mix(page, text, 0.04);
    case "raised": return mix(page, text, 0.1);
    case "border": return mix(page, text, 0.18);
    case "muted": return mix(text, page, 0.4);
    case "accent": case "info": return got.accent ?? plain.blue;
    case "second": return got.accent ?? plain.blue;
    case "danger": case "remove": return got.danger ?? plain.red;
    case "insert": return plain.green;
    case "note": case "warning": return got.warning ?? plain.yellow;
    case "agent": case "codeKeyword": return plain.purple;
    case "codeLiteral": return got.insert ?? plain.green;
    case "codeComment": return got.muted ?? mix(text, page, 0.4);
    case "codeType": return got.info ?? plain.blue;
    default: return text;
  }
}

/** A theme file as a palette. Throws, in words for the person who chose
 *  the file, if it isn't a VS Code theme. */
export function readVsCode(source: string): Palette {
  let file: unknown;
  try {
    file = parseJsonc(source);
  } catch {
    throw new Error("This isn't a VS Code theme: the file isn't JSON.");
  }
  const theme = (file && typeof file === "object" ? file : {}) as { name?: unknown; type?: unknown; include?: unknown; colors?: unknown; tokenColors?: unknown };
  const colors = (theme.colors && typeof theme.colors === "object" ? theme.colors : {}) as Record<string, unknown>;
  const page = colourOver(colors["editor.background"], null);
  const text = colourOver(colors["editor.foreground"], page) ?? colourOver(colors.foreground, page);
  if (!page || !text) {
    if (typeof theme.include === "string") throw new Error(`This VS Code theme takes its colours from another file (${theme.include}): add that file instead.`);
    throw new Error("This isn't a VS Code theme: it has no editor.background and editor.foreground colours.");
  }
  const type = typeof theme.type === "string" ? theme.type.toLowerCase() : "";
  const variant: Variant = /light/.test(type) ? "light" : /dark|black/.test(type) ? "dark" : luminance(page) > luminance(text) ? "light" : "dark";

  const got: Partial<Record<Role, string>> = { page, text };
  for (const role of Object.keys(ROLE_KEYS) as (keyof typeof ROLE_KEYS)[]) {
    // (Backgrounds lie on the page; everything else is drawn over it too.)
    const found = ROLE_KEYS[role].map((k) => colourOver(colors[k], page)).find((c) => c);
    if (found) got[role] = found;
  }
  // Code: the first rule that names the scope (or one under it) and gives a colour.
  const rules = (Array.isArray(theme.tokenColors) ? theme.tokenColors : []) as { scope?: unknown; settings?: { foreground?: unknown } }[];
  const scopesOf = (r: { scope?: unknown }): string[] => (typeof r.scope === "string" ? r.scope.split(",") : Array.isArray(r.scope) ? r.scope.filter((s): s is string => typeof s === "string") : []).map((s) => s.trim());
  for (const role of Object.keys(CODE_SCOPES) as (keyof typeof CODE_SCOPES)[]) {
    for (const scope of CODE_SCOPES[role]) {
      const rule = rules.find((r) => r && scopesOf(r).includes(scope) && colourOver(r.settings?.foreground, page));
      if (rule) {
        got[role] = colourOver(rule.settings!.foreground, page)!;
        break;
      }
    }
  }
  const order: Role[] = ["chrome", "canvas", "surface", "raised", "border", "muted", "accent", "danger", "warning", "insert", "info", "second", "remove", "note", "agent", "codeKeyword", "codeLiteral", "codeComment", "codeType"];
  for (const role of order) got[role] ??= standIn(role, page, text, got, variant);
  return { name: typeof theme.name === "string" && theme.name.trim() ? theme.name.trim() : "VS Code theme", variant, colours: got as Record<Role, string> };
}
