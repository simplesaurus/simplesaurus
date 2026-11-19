import { describe, expect, it } from "vitest";
import { PRESETS, buildDocument } from "../src/print";

const md = "# Title\n\n**Date:** 2026-11-17\n\nText (Smith, 2024)[^s] and more[^a].\n\n```text\n┌───┐\n│ A │\n└───┘\n```\n\n*Figure 1.* A box.\n\n[^s]: Smith, J. (2024). *Zeta*.\n\n[^a]: Adams, B. (2020). *Alpha*.\n";

describe("export documents", () => {
  it("author-date styles: references without footnote numbers, headed References", () => {
    const html = buildDocument(md, { title: "Title", preset: "academic", paper: null, authorDate: true });
    expect(html).not.toMatch(/data-footnote-ref/);
    expect(html).toContain('class="footnotes author-date"><h2 id="footnote-label">References</h2>');
    expect(html).toContain('<p class="figure-caption"><em>Figure 1.</em>');
  });
  it("numbered styles keep the numbers", () => {
    const html = buildDocument(md, { title: "Title", preset: "compact", paper: null, authorDate: false });
    expect(html).toMatch(/data-footnote-ref/);
    expect(html).toContain('class="footnotes numbered"');
  });
  it("PDF documents carry the page settings and lay out their own pages", () => {
    for (const p of PRESETS) {
      const html = buildDocument(md, { title: "Title", preset: p.id, paper: { name: "A4", width: 210, height: 297 }, authorDate: true });
      expect(html).toContain("@page { size: 210mm 297mm; margin: 0; }");
      expect(html).toContain('id="pl-cfg"');
      expect(html).toContain('"opening":"' + p.opening + '"');
    }
  });
});

describe("sanitising a document's own HTML", () => {
  it("keeps markup and drops anything executable", () => {
    const html = buildDocument('Hi <mark>there</mark><script>alert(1)</script> <img src="x.png" onerror="alert(2)"> <a href="javascript:alert(3)">x</a> <iframe src="https://e.com"></iframe>\n', { title: "T", preset: "simplesaurus", paper: null, authorDate: true });
    const doc = html.slice(html.indexOf('<main class="doc"'), html.indexOf("</main>"));
    expect(doc).toContain("<mark>there</mark>");
    expect(doc).toContain('<img src="x.png">');
    expect(doc).not.toMatch(/<script|onerror|javascript:|<iframe/i);
  });
});
