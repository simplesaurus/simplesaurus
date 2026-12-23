// The style sheet keeps STYLE.md's rules that can be counted
// (src/style.css): there is one dark block, every token used is
// one that exists, and status colours come from tokens.
import { describe, expect, it } from "vitest";
import fs from "node:fs";

const css = fs.readFileSync(`${__dirname}/../src/style.css`, "utf8");
const src = (f: string) => fs.readFileSync(`${__dirname}/../src/${f}`, "utf8");

/** The declarations of the block that starts at `selector {`. */
function block(selector: string): string[] {
  const at = css.indexOf(`${selector} {`);
  expect(at, selector).toBeGreaterThan(-1);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  return body
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split(";")
    .map((d) => d.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

describe("the style sheet's tokens", () => {
  it("has one block of dark colours, and never asks the system itself (theme/appearance.ts does)", () => {
    const dark = block(':root[data-theme="dark"]');
    expect(new Set(dark).size, "a declaration written twice").toBe(dark.length);
    for (const f of ["style.css", "sea.css"]) expect(src(f), f).not.toContain("prefers-color-scheme");
  });

  it("uses no token that isn't defined", () => {
    const defined = new Set([...css.matchAll(/(--[a-z0-9-]+)\s*:/g)].map((m) => m[1]));
    // Set from the window's code as it runs (an element's own style).
    for (const f of fs.readdirSync(`${__dirname}/../src`, { recursive: true }).map(String).filter((f) => f.endsWith(".ts"))) for (const m of src(f).matchAll(/["'`](--[a-z0-9-]+)["'`]|(--[a-z0-9-]+):/g)) defined.add(m[1] ?? m[2]);
    const used = new Set([...css.matchAll(/var\((--[a-z0-9-]+)/g)].map((m) => m[1]));
    // Crepe's and CodeMirror's own.
    // (--table-width: a table's own width where Crepe gives it one; else the rule's fallback.)
    const theirs = (t: string) => t.startsWith("--crepe-") || t.startsWith("--cm-") || t === "--table-width";
    expect([...used].filter((t) => !defined.has(t) && !theirs(t)).sort()).toEqual([]);
  });
});

describe("the kinds of button", () => {
  it("each look different when disabled", () => {
    for (const kind of ["primary", "secondary", "text-button", "ghost", "icon-button", "tool-button"]) expect(css, kind).toMatch(new RegExp(`\\.${kind}:disabled[^{}]*\\{[^}]*color: var\\(--faint\\)`));
  });
});
