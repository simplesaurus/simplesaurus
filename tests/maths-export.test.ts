// @vitest-environment jsdom
// Maths in HTML and PDF exports: drawn by KaTeX (with MathML), displayed
// blocks on their own, prices left as text, and the TeX as code when KaTeX
// isn't there.
import { describe, expect, it } from "vitest";
import { buildDocument, type PrintMaths } from "../src/print";
import { loadKatex, renderTex } from "../src/maths-render";

const md = "# Maths\n\nInline $x^2$, displayed $$y$$, and prices $5 and $10.\n\n$$\n\\frac{a}{b}\n$$\n";
const body = (html: string) => html.slice(html.indexOf('<main class="doc"'), html.indexOf("</main>"));

describe("maths in exports", () => {
  it("is drawn by KaTeX, with MathML, and prices stay text", async () => {
    await loadKatex();
    const maths: PrintMaths = { css: ".katex{}", render: (tex, display) => renderTex(tex, display, true).html ?? null };
    for (const paper of [null, { name: "A4", width: 210, height: 297 }]) {
      const html = buildDocument(md, { title: "Maths", preset: "simplesaurus", paper, authorDate: false, maths });
      const doc = body(html);
      expect(doc.match(/<span class="katex">/g)?.length).toBe(3);
      expect(doc.match(/class="katex-display"/g)?.length).toBe(2);
      expect(doc).toContain("<math");
      expect(doc).toContain('<div class="math-display">');
      expect(doc).toContain("prices $5 and $10.");
      expect(html).toContain(".katex{}");
    }
  });

  it("without KaTeX, maths is its TeX as code", () => {
    const doc = body(buildDocument(md, { title: "Maths", preset: "simplesaurus", paper: null, authorDate: false }));
    expect(doc).toContain('<code class="math-source">$x^2$</code>');
    expect(doc).toContain('<pre><code class="math-source">$$\\frac{a}{b}$$</code></pre>');
    expect(doc).not.toContain("katex");
  });

  it("maths KaTeX can't draw is its TeX", async () => {
    await loadKatex();
    const maths: PrintMaths = { css: "", render: (tex, display) => renderTex(tex, display, true).html ?? null };
    const doc = body(buildDocument("Bad $\\frac{a$ here.\n", { title: "T", preset: "simplesaurus", paper: null, authorDate: false, maths }));
    expect(doc).toContain('<code class="math-source">$\\frac{a$</code>');
  });
});
