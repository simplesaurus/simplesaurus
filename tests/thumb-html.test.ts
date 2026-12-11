// @vitest-environment node
// A thumbnail's HTML (src/thumb-html.ts) is made in a worker, which has no
// page: it must work without one (no `document`), entities included.
import { describe, expect, it } from "vitest";
import { thumbHtml } from "../src/thumb-html";

describe("thumbnail HTML", () => {
  it("is made without a page, entities and all", () => {
    expect(typeof (globalThis as { document?: unknown }).document).toBe("undefined");
    expect(thumbHtml("# Fish &amp; chips\n\nCaf&eacute; text.\n").trim()).toBe("<h1>Fish &amp; chips</h1>\n<p>Café text.</p>");
  });

  it("shows the text as it reads, without notes or hidden blocks", () => {
    const html = thumbHtml("# T\n\n<!--note: check this-->Noted<!--/note--> text.\n\n<!-- simplesaurus:layout a4 -->\n");
    expect(html).toContain("Noted text.");
    expect(html).not.toMatch(/check this|simplesaurus|<!--/);
  });

  it("leaves out front matter and pictures, and shows maths as its TeX", () => {
    const html = thumbHtml("---\ntags: [a]\n---\n# T\n\n![A cat](https://example.com/cat.png)\n\nArea $x^2$.\n");
    expect(html).not.toMatch(/tags:|<img|example\.com/);
    expect(html).toContain("x^2");
  });
});
