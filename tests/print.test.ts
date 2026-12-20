// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { DIAGRAM_THEMES, PRESETS, buildDocument, polish, presetText } from "../src/print";
import { exportMarkdown } from "../cli/core";

const md = "# Title\n\n**Date:** 2026-11-17\n\nText (Smith, 2024)[^s] and more[^a].\n\n```text\n┌───┐\n│ A │\n└───┘\n```\n\n*Figure 1.* A box.\n\n[^s]: Smith, J. (2024). *Zeta*.\n\n[^a]: Adams, B. (2020). *Alpha*.\n";

describe("export documents", () => {
  it("author-date styles: references without footnote numbers, headed References", () => {
    const html = buildDocument(md, { title: "Title", preset: "school", paper: null, authorDate: true });
    expect(html).not.toMatch(/data-footnote-ref/);
    expect(html).toContain('class="footnotes author-date"><h2 id="footnote-label">References</h2>');
    expect(html).toContain('<p class="figure-caption"><em>Figure 1.</em>');
  });
  it("author-date styles: a citation is a link to its entry", () => {
    const of = (text: string) => buildDocument(`# T\n\n${text}\n\n[^s]: Smith, J. (2024). *Zeta*.\n`, { title: "T", preset: "school", paper: null, authorDate: true });
    const link = (text: string) => `<a class="cite" href="#user-content-fn-s" id="user-content-fnref-s">${text}</a>`;
    expect(of("Fast (Smith, 2024)[^s].")).toContain(`<p>Fast ${link("(Smith, 2024)")}.</p>`);
    expect(of("Fast (Smith, 2024)[^s].")).toContain('<li id="user-content-fn-s">');
    // Brackets in the name, and the year alone where the name is in the sentence.
    expect(of("Fast (Health Organization (WHO) & Co, 2024)[^s].")).toContain(link("(Health Organization (WHO) &amp; Co, 2024)"));
    expect(of("Smith (2024)[^s] says so.")).toContain(`<p>Smith ${link("(2024)")} says so.</p>`);
    // Nothing in brackets, and one already in a link.
    expect(of("So says Smith[^s].")).toContain("<p>So says Smith.</p>");
    expect(of('<a href="https://example.com">see (Smith, 2024)[^s]</a>')).not.toContain('class="cite"');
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

describe("a PDF's running head and foot", () => {
  /** The page's own scripts, as a browser would run them. */
  const scripts = (html: string) => [...new DOMParser().parseFromString(html, "text/html").querySelectorAll("script:not([type])")].map((s) => s.textContent ?? "");

  it("are scripts that parse (they are text to the type checker)", () => {
    for (const p of PRESETS) {
      const html = buildDocument(md, { title: "Title", preset: p.id, paper: { name: "A4", width: 210, height: 297 }, authorDate: true });
      for (const code of scripts(html)) expect(() => new Function(code)).not.toThrow();
    }
  });
});

describe("what an exported page shows", () => {
  const page = (md: string) => buildDocument(md, { title: "T", preset: "simplesaurus", paper: null, authorDate: true });

  it("a task list's boxes, ticked or not (the checkbox control itself is never kept)", () => {
    const html = page("# T\n\n- [ ] To do\n- [x] Done\n");
    expect(html).not.toContain("<input");
    // (No bullet beside the box.)
    expect(html.match(/<li class="task-list-item">/g)).toHaveLength(2);
    expect(html).toMatch(/<span class="task-box" role="img" aria-label="Not done"><\/span>\s*To do/);
    expect(html).toMatch(/<span class="task-box done" role="img" aria-label="Done"><\/span>\s*Done/);
  });

  it("a table's columns aligned as the Markdown says", () => {
    const html = page("# T\n\n| A | B |\n| --- | ---: |\n| x | 1 |\n");
    expect(html).toContain('<td align="right">1</td>');
    // Left only where the Markdown gives no alignment.
    expect(html).toContain("th:not([align]), td:not([align]) { text-align: left; }");
    expect(html).not.toMatch(/th, td \{[^}]*text-align: left/);
  });

  it("==highlight== as a highlight, and none of the writer's %%comments%%", () => {
    const html = polish("<p>Some ==marked words== here.%% private %% And <code>==code==</code> and 2 == 2 stay.</p><p>%%only a comment%%</p>");
    expect(html).toBe("<p>Some <mark>marked words</mark> here. And <code>==code==</code> and 2 == 2 stay.</p>");
  });

  it("a drawing in box characters marked as one, and code left as code", () => {
    const html = polish("<pre><code>┌───┐\n│ A │\n└───┘</code></pre><pre><code>x = 1</code></pre>");
    expect(html).toBe('<pre class="diagram"><code>┌───┐\n│ A │\n└───┘</code></pre><pre><code>x = 1</code></pre>');
  });

  it("an Obsidian callout as a titled box, with its own title or its kind's", () => {
    expect(polish("<blockquote>\n<p>[!note] Read this\nIts body.</p>\n</blockquote>")).toBe('<div class="callout callout-note"><p class="callout-title">Read this</p>\n<p>Its body.</p>\n</div>');
    expect(polish("<blockquote><p>[!WARNING]\nCareful.</p></blockquote>")).toBe('<div class="callout callout-warning"><p class="callout-title">Warning</p><p>Careful.</p></div>');
    // An ordinary quote stays a quote.
    expect(polish("<blockquote><p>Said someone.</p></blockquote>")).toBe("<blockquote><p>Said someone.</p></blockquote>");
  });

  it("a picture alone as a figure, and one among words in its line", () => {
    expect(polish('<p><img src="a.png" alt=""></p>')).toBe('<p><img src="a.png" alt=""></p>');
    expect(polish('<p>See <img src="a.png" alt=""> here.</p>')).toBe('<p>See <img src="a.png" alt="" class="inline"> here.</p>');
  });

  it("keeps a page break (a paragraph holding a no-break space)", () => {
    expect(page("# T\n\nOne.\n\n&nbsp;\n\nTwo.\n")).toContain('<div class="page-break"></div>');
  });
});

describe("sanitising a document's own HTML", () => {
  it("keeps markup and drops anything executable", () => {
    const html = buildDocument('Hi <mark>there</mark><script>alert(1)</script> <img src="x.png" onerror="alert(2)"> <a href="javascript:alert(3)">x</a> <iframe src="https://e.com"></iframe>\n', { title: "T", preset: "simplesaurus", paper: null, authorDate: true });
    const doc = html.slice(html.indexOf('<main class="doc"'), html.indexOf("</main>"));
    expect(doc).toContain("<mark>there</mark>");
    // (Kept, without its handler; "inline": it has words beside it.)
    expect(doc).toContain('<img src="x.png" class="inline">');
    expect(doc).not.toMatch(/<script|onerror|javascript:|<iframe/i);
  });
});

describe("sanitising HTML blocks, which Markdown passes through as written", () => {
  const build = (md: string, paper: boolean) =>
    buildDocument(md, { title: "T", preset: "simplesaurus", paper: paper ? { name: "A4", width: 210, height: 297 } : null, authorDate: true, preview: paper });
  /** The document's part of the page, parsed as a browser would. */
  const docOf = (html: string) => new DOMParser().parseFromString(html, "text/html").getElementById("pl-src")!;
  const inert = (doc: HTMLElement) => {
    expect(doc.querySelector("script")).toBeNull();
    for (const el of doc.querySelectorAll("*"))
      for (const a of el.attributes) {
        expect(a.name.toLowerCase().startsWith("on"), `${el.tagName} ${a.name}`).toBe(false);
        expect(a.value.replace(/[\u0000-\u0020]/g, "").toLowerCase()).not.toContain("javascript:");
      }
  };
  const cases: [string, string][] = [
    ["a handler straight after a quoted attribute", '<div><img src="x.png"onerror="alert(1)"></div>\n'],
    ["a handler straight after /", '<div><img/onerror="alert(1)" src="x.png"></div>\n'],
    ["a listed tag inside a script tag's name", "<div>\n<scr<embed>ipt>alert(1)</scr<embed>ipt>\n</div>\n"],
    ["an entity-encoded javascript: link", '<div><a href="&#106;avascript:alert(1)">x</a> <a href="java&#x09;script:alert(2)">y</a></div>\n'],
  ];
  for (const [name, md] of cases)
    it(name, () => {
      inert(docOf(build(md, false)));
      inert(docOf(build(md, true)));
    });
  it("keeps the document's ordinary markup and addresses", () => {
    const doc = docOf(build('<div class="note"><a href="https://e.com/a?b=1&c=2">e</a> <a href="#s">s</a> <a href="mailto:a@b.c">m</a> <img src="images/x.png" alt="x"></div>\n', false));
    expect(doc.querySelector(".note a[href='https://e.com/a?b=1&c=2']")).not.toBeNull();
    expect(doc.querySelector("a[href='#s']")).not.toBeNull();
    expect(doc.querySelector("a[href='mailto:a@b.c']")).not.toBeNull();
    expect(doc.querySelector("img[src='images/x.png'][alt=x]")).not.toBeNull();
  });
});

describe("the page's own policy", () => {
  it("lets only the page's own scripts run", () => {
    for (const paper of [null, { name: "A4", width: 210, height: 297 }]) {
      const html = buildDocument("Hi\n", { title: "T", preset: "simplesaurus", paper, authorDate: true, preview: !!paper });
      const d = new DOMParser().parseFromString(html, "text/html");
      const csp = d.querySelector<HTMLMetaElement>('meta[http-equiv="Content-Security-Policy"]');
      expect(csp, "a policy").not.toBeNull();
      // It comes before anything that could load or run.
      expect([...d.head.children].indexOf(csp!)).toBeLessThan(2);
      const policy = csp!.content;
      expect(policy).not.toContain("unsafe-inline");
      expect(policy).toMatch(/object-src 'none'/);
      const nonce = /script-src 'nonce-([^']+)'/.exec(policy)?.[1];
      expect(nonce).toBeTruthy();
      for (const s of d.querySelectorAll("script:not([type='application/json'])")) expect(s.getAttribute("nonce")).toBe(nonce);
    }
  });
  it("is different each time it is built", () => {
    const n = (h: string) => /'nonce-([^']+)'/.exec(h)?.[1];
    const o = { title: "T", preset: "simplesaurus" as const, paper: null, authorDate: true };
    expect(n(buildDocument("a", o))).not.toBe(n(buildDocument("a", o)));
  });
});

describe("a note of the writer's (author-date styles)", () => {
  const md = "# T\n\nA claim.[^src] An aside.[^aside]\n\n[^src]: Lovelace, A. (1843). *Notes*. <https://x.org>\n[^aside]: By the editor, not the author.\n";
  it("keeps its number on the page and is listed under Notes, apart from the References", () => {
    const html = buildDocument(exportMarkdown(md, "apa"), { title: "T", preset: "simplesaurus", paper: null, authorDate: true, preview: false });
    expect(html).toMatch(/An aside\.<sup><a [^>]*class="note-ref">1<\/a><\/sup>/);
    expect(html).toMatch(/<ol class="notes">\s*<li id="user-content-fn-aside">/);
    const refs = html.slice(html.indexOf("<section data-footnotes"));
    expect(refs).toContain("Lovelace");
    expect(refs).not.toContain("By the editor");
  });
});

describe("a line of text on paper", () => {
  // (print.ts MEASURE. An average character is 0.53 of the size wide in
  // Inter and about half of it in Arial, Times and Source Serif.)
  it.each(PRESETS.map((p) => [p.name, p] as const))("%s: 45 to 90 characters on its paper (Compact: to 105)", (_name, p) => {
    const t = presetText(p.id);
    const paper = p.id === "book" ? 152.4 : 210;
    const [, , inner = 0, outer = 0] = t.margins;
    const width = ((paper - inner - outer) / 25.4) * 72;
    const characters = width / (t.size * (/^Inter/.test(t.stack) ? 0.53 : 0.5));
    expect(characters).toBeGreaterThanOrEqual(45);
    // (Compact is dense on purpose: narrow margins, and a longer line for them.)
    expect(characters).toBeLessThanOrEqual(p.id === "compact" ? 105 : 90);
  });
});

describe("the title block and drawings on an exported page", () => {
  const page = (md: string, preset: "simplesaurus" | "latex" = "simplesaurus") => buildDocument(md, { title: "T", preset, paper: null, authorDate: true });

  it("details written on lines one after another are a line each, in their order", () => {
    const html = page("# T\n\n**Author:** Ada\n**Date:** 18 December\n**Status:** Draft\n\nText.\n");
    const lines = [...html.matchAll(/<p class="detail detail-([a-z]+)"><strong class="detail-label">/g)].map((m) => m[1]);
    expect(lines).toEqual(["author", "date", "status"]);
    expect(html).toContain('<p class="detail detail-date"><strong class="detail-label">Date:</strong> 18 December</p>');
  });

  it("a first section headed Summary is marked as the abstract, a caption in it still a caption", () => {
    const html = page("# T\n\n## Summary\n\nShort.\n\n*Figure 1.* A box.\n\n## Next\n\nMore.\n");
    expect(html).toContain('class="abstract-head"');
    expect(html).toContain('<p class="abstract">Short.</p>');
    expect(html).toContain('<p class="abstract figure-caption"><em>Figure 1.</em>');
  });

  it("a drawing in box characters is redrawn as shapes in the style's look", () => {
    const md = "# T\n\n```text\n┌───┐\n│ A │\n└───┘\n```\n";
    const html = page(md);
    expect(html).toMatch(/<pre class="diagram drawn"><svg class="drawing"/);
    expect(html).toContain(`fill="${DIAGRAM_THEMES.simplesaurus.fill}"`);
    expect(page(md, "latex")).not.toContain("<rect");
  });

  it("code that is no drawing stays code", () => {
    expect(page("# T\n\n```ts\nconst a = 1;\n```\n")).toContain("<pre><code");
  });

  it("every style has a look for drawings", () => {
    expect(Object.keys(DIAGRAM_THEMES).sort()).toEqual(PRESETS.map((p) => p.id).sort());
  });
});
