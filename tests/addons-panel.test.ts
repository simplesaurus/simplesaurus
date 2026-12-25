// An add-on's panel page (src/addons/panel.ts): what the frame is given
// before the add-on's own page.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { PAGE_POLICY, PANEL_COLOURS, pageDocument, panelColours } from "../src/addons/panel-page";

describe("a panel page's document", () => {
  it("starts with a policy that allows no network and nothing from outside the page, then the bridge, then the page", () => {
    const d = pageDocument("<!DOCTYPE html><html><body><p>Hi</p></body></html>");
    expect(d.startsWith(`<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}"><script>`)).toBe(true);
    expect(PAGE_POLICY).toMatch(/^default-src 'none';/);
    expect(PAGE_POLICY).not.toMatch(/connect-src|https?:|'self'/);
    expect(PAGE_POLICY).toContain("form-action 'none'");
    // The page's own doctype is dropped (one is enough), the rest kept.
    expect(d.match(/<!DOCTYPE/gi)).toHaveLength(1);
    expect(d.endsWith("<html><body><p>Hi</p></body></html>")).toBe(true);
    expect(d.indexOf("simplesaurus")).toBeLessThan(d.indexOf("<p>Hi"));
  });
});

describe("the colours a panel page is given", () => {
  it("each have a value in the window's style sheet, in light and dark", () => {
    const css = fs.readFileSync(`${__dirname}/../src/style.css`, "utf8");
    for (const selector of [":root", ':root[data-theme="dark"]']) {
      const at = css.indexOf(`${selector} {`);
      const block = css.slice(at, css.indexOf("\n}", at));
      const given = panelColours((token) => new RegExp(`\\s${token}:([^;]+);`).exec(block)?.[1] ?? "");
      expect(Object.entries(given).filter(([, v]) => !v), selector).toEqual([]);
    }
  });

  it("include every one the example add-on uses, and it puts no fixed white on the accent", () => {
    const page = fs.readFileSync(`${__dirname}/../addons/gantt/panel.html`, "utf8");
    const used = new Set([...page.matchAll(/var\((--[a-z-]+)/g)].map((m) => m[1]!));
    expect([...used].filter((v) => v !== "--font" && !(PANEL_COLOURS as readonly string[]).includes(v))).toEqual([]);
    expect(page).not.toMatch(/[ {;]color: (#fff|white)/);
  });
});
