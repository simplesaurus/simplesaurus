// An add-on's panel page (src/addons/panel.ts): what the frame is given
// before the add-on's own page.
import { describe, expect, it } from "vitest";
import { PAGE_POLICY, pageDocument } from "../src/addons/panel-page";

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
