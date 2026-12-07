// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { readBase16 } from "../src/theme/base16";
import { contrast, mix, parseHex, readable } from "../src/theme/colour";
import { BUILTIN_SCHEMES } from "../src/theme/builtin";
import { THEME_FORMATS, paletteOf, schemeFromFile } from "../src/theme/formats";
import { ROLES, applyPalette, vars } from "../src/theme/palette";
import { parseJsonc, readVsCode } from "../src/theme/vscode";

const GRUVBOX = `system: "base16"
name: "Gruvbox dark, hard"
author: "Dawid Kurek"
variant: "dark"
palette:
  base00: "#1d2021" # ----
  base01: "#3c3836"
  base02: "#504945"
  base03: "#665c54"
  base04: "#bdae93"
  base05: "#d5c4a1"
  base06: "#ebdbb2"
  base07: "#fbf1c7"
  base08: "#fb4934"
  base09: "#fe8019"
  base0A: "#fabd2f"
  base0B: "#b8bb26"
  base0C: "#8ec07c"
  base0D: "#83a598"
  base0E: "#d3869b"
  base0F: "#d65d0e"
`;
// The older shape: no palette key, no "#", no variant.
const SOLARIZED_LIGHT = `scheme: "Solarized Light"
author: "Ethan Schoonover"
base00: "fdf6e3"
base01: "eee8d5"
base02: "93a1a1"
base03: "839496"
base04: "657b83"
base05: "586e75"
base06: "073642"
base07: "002b36"
base08: "dc322f"
base09: "cb4b16"
base0A: "b58900"
base0B: "859900"
base0C: "2aa198"
base0D: "268bd2"
base0E: "6c71c4"
base0F: "d33682"
`;

describe("colours", () => {
  it("are read, mixed and compared", () => {
    expect(parseHex("#fff")).toEqual([255, 255, 255]);
    expect(parseHex("1d2021")).toEqual([29, 32, 33]);
    expect(parseHex("blue")).toBeNull();
    expect(mix("#000000", "#ffffff", 0.5)).toBe("#808080");
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21);
  });
  it("a colour too faint for its background is made to read; one that reads is left", () => {
    expect(readable("#665c54", "#1d2021", 4.5)).not.toBe("#665c54");
    expect(contrast(readable("#665c54", "#1d2021", 4.5), "#1d2021")).toBeGreaterThanOrEqual(4.5);
    expect(readable("#d5c4a1", "#1d2021", 4.5)).toBe("#d5c4a1");
  });
});

describe("a Base16 scheme", () => {
  it("is read in the current shape", () => {
    const p = readBase16(GRUVBOX);
    expect(p).toMatchObject({ name: "Gruvbox dark, hard", variant: "dark" });
    expect(p.colours).toMatchObject({ page: "#1d2021", text: "#d5c4a1", accent: "#83a598", insert: "#b8bb26", remove: "#fb4934", note: "#fabd2f" });
    expect(Object.keys(p.colours).sort()).toEqual([...ROLES].sort());
  });
  it("is read in the older shape, light or dark by its colours", () => {
    expect(readBase16(SOLARIZED_LIGHT)).toMatchObject({ name: "Solarized Light", variant: "light", colours: { page: "#fdf6e3" } });
  });
  it("says what is wrong with a file that isn't one", () => {
    expect(() => readBase16("# Notes\n\nNot a scheme.\n")).toThrow(/isn't a Base16 scheme/);
    expect(() => readBase16(GRUVBOX.replace(/.*base0F.*\n/, ""))).toThrow(/missing base0F/);
  });
});

describe("a palette", () => {
  it("gives the stylesheet colours that read on the page, whatever the scheme's own contrast", () => {
    for (const src of [GRUVBOX, SOLARIZED_LIGHT]) {
      const p = readBase16(src);
      const v = vars(p);
      for (const name of ["--text", "--muted", "--code-comment", "--code-keyword"]) expect(contrast(v[name]!, v["--page"]!), `${p.name} ${name}`).toBeGreaterThanOrEqual(4.5);
      for (const name of ["--accent", "--danger", "--suggest", "--faint"]) expect(contrast(v[name]!, v["--page"]!), `${p.name} ${name}`).toBeGreaterThanOrEqual(3);
      // In menus and boxes and around the page too, not only on the page.
      for (const ground of ["--surface", "--canvas", "--app-bg"]) for (const name of ["--text", "--muted"]) expect(contrast(v[name]!, v[ground]!), `${p.name} ${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(v["--on-accent"]!, v["--accent"]!)).toBeGreaterThanOrEqual(3);
    }
  });
  it("is put on the window and taken off again, leaving nothing behind", () => {
    const root = document.documentElement;
    root.style.setProperty("--font-scale", "1");
    applyPalette(root, readBase16(GRUVBOX));
    expect(root.style.getPropertyValue("--page")).toBe("#1d2021");
    expect(root.dataset.theme).toBe("dark");
    expect(root.dataset.scheme).toBe("Gruvbox dark, hard");
    expect(JSON.parse(localStorage.getItem("simplesaurus-scheme")!).vars["--page"]).toBe("#1d2021");
    applyPalette(root, null);
    expect(root.style.getPropertyValue("--page")).toBe("");
    expect(root.style.getPropertyValue("--font-scale")).toBe("1");
    expect(root.dataset.scheme).toBeUndefined();
    expect(localStorage.getItem("simplesaurus-scheme")).toBeNull();
  });
});

// A theme as VS Code writes one: comments, trailing commas, colours that
// are partly see-through, scopes as a list or as one string.
const VSCODE = `{
  // A made-up theme.
  "name": "Night shift",
  "type": "dark",
  "colors": {
    "editor.background": "#101820",
    "editor.foreground": "#d0d8e0",
    "sideBar.background": "#0c1218",
    "button.background": "#3b82f6",
    "panel.border": "#ffffff20", /* see-through: over the page */
    "editorLineNumber.foreground": "#5a6672",
    "errorForeground": "#f87171",
    "terminal.ansiGreen": "#4ade80",
  },
  "tokenColors": [
    { "scope": ["comment", "punctuation.definition.comment"], "settings": { "foreground": "#5a6672", "fontStyle": "italic" } },
    { "scope": "keyword, storage", "settings": { "foreground": "#c084fc" } },
    { "name": "Strings // not a comment", "scope": "string", "settings": { "foreground": "#fbbf24" } },
  ],
}`;

describe("a VS Code theme", () => {
  it("is read: its window colours by name, its code colours by scope", () => {
    const p = readVsCode(VSCODE);
    expect(p.name).toBe("Night shift");
    expect(p.variant).toBe("dark");
    expect(p.colours).toMatchObject({ page: "#101820", text: "#d0d8e0", canvas: "#0c1218", accent: "#3b82f6", muted: "#5a6672", danger: "#f87171", insert: "#4ade80", codeComment: "#5a6672", codeKeyword: "#c084fc", codeLiteral: "#fbbf24" });
    // See-through colours are what shows over the page.
    expect(p.colours.border).toBe(mix("#101820", "#ffffff", 0x20 / 255));
  });
  it("gets every role, from the page and its words where the theme names none", () => {
    const p = readVsCode('{ "colors": { "editor.background": "#ffffff", "editor.foreground": "#222222" } }');
    expect(p.name).toBe("VS Code theme");
    expect(p.variant).toBe("light");
    for (const role of ROLES) expect(parseHex(p.colours[role]), role).not.toBeNull();
    for (const [name, value] of Object.entries(vars(p))) if (name.startsWith("--text") || name === "--muted") expect(contrast(parseHex(value) ? value : "#000000", "#ffffff"), name).toBeGreaterThanOrEqual(4.5);
  });
  it("says what is wrong with a file that isn't one, or keeps its colours elsewhere", () => {
    expect(() => readVsCode("not json")).toThrow(/isn't JSON/);
    expect(() => readVsCode('{ "name": "x" }')).toThrow(/no editor.background/);
    expect(() => readVsCode('{ "include": "./base.json", "tokenColors": [] }')).toThrow(/add that file instead/);
  });
  it("reads JSON with comments and trailing commas, leaving strings alone", () => {
    expect(parseJsonc('{ "a": "// not a comment", /* b */ "c": [1, 2,], }')).toEqual({ a: "// not a comment", c: [1, 2] });
  });
  it("is kept and read back like any scheme", () => {
    const kept = schemeFromFile(VSCODE, "night-shift.json");
    expect(kept).toMatchObject({ name: "Night shift", format: "vscode" });
    expect(paletteOf(kept)?.colours.page).toBe("#101820");
  });
});

describe("a scheme file", () => {
  it("is kept as the file itself, under the scheme's name, and read back", () => {
    const kept = schemeFromFile(GRUVBOX, "gruvbox-dark-hard.yaml");
    expect(kept).toEqual({ name: "Gruvbox dark, hard", format: "base16", source: GRUVBOX });
    expect(paletteOf(kept)?.colours.page).toBe("#1d2021");
    expect(paletteOf({ name: "x", format: "from-a-newer-version", source: "?" })).toBeNull();
  });
  it("that no format reads is refused with the reason", () => {
    expect(() => schemeFromFile("{}", "theme.json")).toThrow(/isn't a VS Code theme/);
    expect(() => schemeFromFile("{}", "theme.yaml")).toThrow(/isn't a Base16 scheme/);
    expect(THEME_FORMATS.map((f) => f.id)).toContain("base16");
  });
});

describe("the schemes that come with Simplesaurus", () => {
  it("are all read, light and dark among them, each with words that read on every background", () => {
    expect(BUILTIN_SCHEMES.length).toBeGreaterThanOrEqual(8);
    expect(new Set(BUILTIN_SCHEMES.map((s) => s.name)).size).toBe(BUILTIN_SCHEMES.length);
    const palettes = BUILTIN_SCHEMES.map((s) => paletteOf(s));
    expect(new Set(palettes.map((p) => p?.variant))).toEqual(new Set(["light", "dark"]));
    for (const p of palettes) {
      expect(p).not.toBeNull();
      const v = vars(p!);
      for (const ground of ["--page", "--surface", "--canvas", "--app-bg"]) for (const name of ["--text", "--muted"]) expect(contrast(v[name]!, v[ground]!), `${p!.name} ${name} on ${ground}`).toBeGreaterThanOrEqual(4.5);
    }
  });
});
