// @vitest-environment jsdom
// Pandoc's part in Import and Export (src/pandoc.ts, src/import.ts), and
// the line in Settings about it. What Pandoc itself is asked is tested in
// src-tauri/src/pandoc.rs.
import { beforeEach, describe, expect, it, vi } from "vitest";

const status = { version: "3.5" as string | null, tooOld: false, imports: ["odt", "tex"], exports: ["epub", "latex"] };
const calls: [string, unknown][] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: unknown) => {
    calls.push([cmd, args]);
    if (cmd === "pandoc_status") return { ...status };
    if (cmd === "pandoc_import") return { title: "Notes", text: "Text ![A](media/a.png) ![B](b.wmf)", images: [{ src: "media/a.png", ext: "png", base64: "UE5H" }] };
    if (cmd === "import_doc") return "notes.md";
    if (cmd === "image_save") return "images/a-1.png";
    if (cmd === "save_doc") return { id: "notes.md" };
    if (cmd === "pandoc_export") return "/tmp/t.epub";
    return [];
  }),
}));
const opened: string[] = [];
vi.mock("../src/open-external", () => ({ mayOpen: () => true, openExternal: async (u: string) => void opened.push(u) }));

import { cantImport, droppedForImport, importFiles, importSummary, pandocMarkdown } from "../src/import";
import { onDocument } from "./on-screen";
import { diagramFence } from "../src/diagrams/chart-file";
import { INK_EXAMPLE } from "../src/diagrams/ink";
import { BIB_MARK } from "../src/format/csl";
import { PANDOC_PAGE, forPandoc, lookForPandoc } from "../src/pandoc";

const none = { title: "", images: [] };
beforeEach(() => {
  calls.length = 0;
  Object.assign(status, { version: "3.5", tooOld: false, imports: ["odt", "tex"], exports: ["epub", "latex"] });
});

describe("a file Pandoc read", () => {
  it("is titled by its title, its headings under it; else by its first heading; else its name", () => {
    expect(pandocMarkdown({ ...none, title: "Report", text: "# One\n\n## Two\n\nText." }, "r.odt").markdown).toBe("# Report\n\n## One\n\n### Two\n\nText.\n");
    expect(pandocMarkdown({ ...none, text: "# One\n\nText." }, "r.odt").markdown).toBe("# One\n\nText.\n");
    expect(pandocMarkdown({ ...none, text: "Text." }, "Old notes.odt").markdown).toBe("# Old notes\n\nText.\n");
  });

  it("has no HTML left in it, but what is in code", () => {
    const { markdown } = pandocMarkdown(
      { ...none, text: '# T\n\nH<sub>2</sub>O, <span id="x">see</span> [below](#ch2). `<span>`\n\n<table>\n<tr><td><ul><li>a</li></ul></td><td>b</td></tr>\n</table>\n\nEnd.' },
      "t.epub",
    );
    expect(markdown).toBe("# T\n\nH2O, see below. `<span>`\n\n| a | b |\n| --- | --- |\n\nEnd.\n");
  });

  it("has its maths blocks on lines of their own", () => {
    expect(pandocMarkdown({ ...none, text: "# T\n\n$$x = 1$$\n\nand $y$" }, "t.tex").markdown).toContain("$$\nx = 1\n$$\n\nand $y$");
  });

  it("brings the images in it, and says so of those it only names", () => {
    const r = pandocMarkdown({ title: "", text: '# T\n\n![A](./media/a%20b.png "t") ![B](fig/b.png) ![C](https://example.org/c.png)', images: [{ src: "media/a b.png", ext: "png", base64: "UE5H" }] }, "t.tex");
    expect(r.markdown).toContain("![A](simplesaurus-import-1.png) (Image: B) ![C](https://example.org/c.png)");
    expect([...r.images[0]!.bytes]).toEqual([80, 78, 71]);
    expect(r.missing).toBe(1);
    expect(importSummary({ ids: ["a"], failed: [], word: false, missing: 1 })).toBe("Imported 1 document. 1 image wasn't brought in: it isn't in the file, or can't be shown here.");
  });

  // As Pandoc 3.15 gives a small file saved as each kind.
  it("keeps an image with a size, and a title that came as a bold line", () => {
    const image = [{ src: "media/Pictures/0 1.png", ext: "png", base64: "UE5H" }];
    const odt = pandocMarkdown({ title: "", images: image, text: '**My title**\n\n# <span id="anchor"></span>One\n\n<img src="media/Pictures/0%201.png" style="width:4pt;height:4pt" />\n\nCap' }, "t.odt");
    expect(odt).toMatchObject({ markdown: "# My title\n\n## One\n\n![](simplesaurus-import-1.png)\n\nCap\n", missing: 0 });
    const epub = pandocMarkdown({ title: "My title", images: image, text: '<span id="title_page.xhtml"></span>\n\n# One\n\n<figure>\n<img src="media/Pictures/0 1.png" alt="Cap" />\n<figcaption aria-hidden="true">Cap</figcaption>\n</figure>\n\nEnd.' }, "t.epub");
    expect(epub).toMatchObject({ markdown: "# My title\n\n## One\n\n![Cap](simplesaurus-import-1.png)\n\n*Cap*\n\nEnd.\n", missing: 0 });
    // A bold line that isn't followed by a heading is the writer's text.
    expect(pandocMarkdown({ ...none, text: "**Note**\n\nText." }, "n.rtf").markdown).toBe("# n\n\n**Note**\n\nText.\n");
  });

  it("goes through the whole import, its image beside it", async () => {
    await lookForPandoc();
    const r = await importFiles([{ name: "Notes.odt", folder: "", bytes: new Uint8Array([1]) }], "");
    expect(r).toMatchObject({ ids: ["notes.md"], failed: [], missing: 1 });
    expect(calls.find(([c]) => c === "save_doc")?.[1]).toMatchObject({ content: "# Notes\n\nText ![A](images/a-1.png) (Image: B)\n" });
  });

  it("is taken when dropped only where Pandoc reads it", async () => {
    const drop = () => droppedForImport([new File(["x"], "a.odt"), new File(["x"], "b.md"), new File(["x"], "c.exe")] as unknown as FileList);
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = async () => new ArrayBuffer(1);
    try {
      expect((await drop()).map((f) => f.name)).toEqual(["a.odt", "b.md"]);
      Object.assign(status, { version: null, imports: [], exports: [] });
      expect((await drop()).map((f) => f.name)).toEqual(["b.md"]);
      expect(cantImport()).toContain("Settings → Import & export");
    } finally {
      File.prototype.arrayBuffer = read;
    }
  });
});

describe("a document for Pandoc to convert", () => {
  const md = "---\nbibliography: /etc/passwd\n---\n\n# T\n\nFast (Smith, 2024)[^s], see[^n].\n\n![A](images/a.png) ![B](/etc/passwd) ![C](https://example.org/c.png) ![x][r]\n\n[^s]: Smith, J. (2024). *Title*. <https://example.org/>\n\n[^n]: See the appendix.\n";
  it("has no front matter, its sources listed at the end, and no image Pandoc would go and read", () => {
    const out = forPandoc(md, { authorDate: true, embeds: true, images: new Map([["images/a.png", "data:image/png;base64,AAAA"]]) });
    expect(out).toBe(
      "# T\n\nFast (Smith, 2024), see[^n].\n\n![A](data:image/png;base64,AAAA) (Image: B) [C](https://example.org/c.png) [x][r]\n\n\n[^n]: See the appendix.\n\n## References\n\nSmith, J. (2024). *Title*. <https://example.org/>\n",
    );
  });
  it("in a numbered style keeps its footnotes, and a text format its links to images", () => {
    const out = forPandoc(md, { authorDate: false, embeds: false, images: null });
    expect(out).toContain("(Smith, 2024)[^s]");
    expect(out).toContain("![A](images/a.png)");
    expect(out).not.toContain("bibliography");
  });
});

describe("where it shows", () => {
  const settle = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r));
  };

  it("Export offers other formats only with Pandoc, and makes the one chosen", async () => {
    const { openExportDialog } = await import("../src/export");
    const src = { title: "T", paged: false, layout: "page" as const, markdown: () => "# T\n\nText.\n", file: () => "" };
    const show = async () => {
      document.body.replaceChildren();
      localStorage.clear();
      onDocument();
      openExportDialog(src, { style: "numbers", setStyle: () => {} });
      await settle();
      return document.querySelector<HTMLElement>('[data-format="other"]')!;
    };
    Object.assign(status, { version: null, imports: [], exports: [] });
    expect((await show()).hidden).toBe(true);
    Object.assign(status, { version: "3.5", exports: ["epub", "latex"] });
    const choice = await show();
    expect(choice.hidden).toBe(false);
    choice.querySelector("input")!.click();
    const kinds = document.querySelector<HTMLSelectElement>(".export-other-select")!;
    expect([...kinds.options].map((x) => x.value)).toEqual(["epub", "latex"]);
    document.querySelector<HTMLElement>(".export-dialog .go")!.click();
    await settle();
    expect(calls.find(([c]) => c === "pandoc_export")?.[1]).toEqual({ name: "t", title: "T", format: "epub", markdown: "# T\n\nText.\n" });
  });

  it("Markdown for Pandoc is saved with its sources in a file beside it, and copied with them inside", async () => {
    const { openExportDialog } = await import("../src/export");
    document.body.replaceChildren();
    // (Remembered from before citations were part of the target.)
    localStorage.setItem("simplesaurus:export", JSON.stringify({ format: "markdown", target: "pandoc", pandoc: true }));
    onDocument();
    const copied: string[] = [];
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (t: string) => void copied.push(t) } });
    openExportDialog(
      { title: "My report", paged: false, layout: "page", markdown: (o) => (o.citeKeys ? `[@a] ${o.bibliography ?? "inside"}\n` : "(A)[^a]\n"), bibtex: () => "@misc{a}", file: () => "" },
      { style: "numbers", setStyle: () => {} },
    );
    await settle();
    expect(document.querySelector<HTMLSelectElement>(".export-target-select")!.value).toBe("pandoc");
    expect(document.querySelector(".export-preview")!.textContent).toBe("[@a] my-report.bib\n");
    document.querySelector<HTMLElement>(".export-dialog .copy")!.click();
    await settle();
    expect(copied).toEqual(["[@a] inside\n"]);
    document.querySelector<HTMLElement>(".export-dialog .go")!.click();
    await settle();
    expect(calls.find(([c]) => c === "save_export")?.[1]).toMatchObject({ contents: "[@a] my-report.bib\n", beside: { name: "my-report.bib", contents: "@misc{a}", mark: BIB_MARK } });
  });

  it("finding Pandoc doesn't draw the preview a second time", async () => {
    const { openExportDialog } = await import("../src/export");
    Object.assign(status, { version: null, imports: [], exports: [] });
    await lookForPandoc();
    Object.assign(status, { version: "3.5", exports: ["epub", "latex"] });
    document.body.replaceChildren();
    localStorage.clear();
    onDocument();
    const markdown = vi.fn(() => "# T\n");
    openExportDialog({ title: "T", paged: false, layout: "page", markdown, file: () => "" }, { style: "numbers", setStyle: () => {} });
    const drawn = markdown.mock.calls.length;
    await settle();
    expect(document.querySelector<HTMLElement>('[data-format="other"]')!.hidden).toBe(false);
    expect(document.querySelector<HTMLSelectElement>(".export-other-select")!.value).toBe("epub");
    expect(markdown.mock.calls.length).toBe(drawn);
  });

  it("Settings says whether it is installed, and links to where to get it", async () => {
    const { openSettings } = await import("../src/settings");
    const { settingsSection } = await import("../src/layout/kinds");
    const show = async () => {
      document.body.replaceChildren();
      openSettings(settingsSection("import-export"));
      await settle();
      return document.querySelector<HTMLElement>(".pandoc-box")!;
    };
    Object.assign(status, { version: null, imports: [], exports: [] });
    const box = await show();
    expect(box.textContent).toContain("Pandoc isn't installed.");
    const link = box.querySelector<HTMLAnchorElement>("a")!;
    expect([link.href, link.hidden]).toEqual([PANDOC_PAGE, false]);
    link.click();
    expect(opened).toEqual([PANDOC_PAGE]);
    // Installed since: found without starting again.
    Object.assign(status, { version: "3.5" });
    box.querySelector("button")!.click();
    await settle();
    expect(calls.at(-1)).toEqual(["pandoc_status", { again: true }]);
    expect(box.textContent).toContain("Pandoc 3.5 is installed");
    expect(link.hidden).toBe(true);
  });
});

describe("a drawing made by hand", () => {
  const md = `# T\n\nBefore.\n\n${diagramFence("drawing", INK_EXAMPLE)}\n\n*Figure 1.* A pump.\n\nAfter.\n`;
  const made = (embeds: boolean) => forPandoc(md, { authorDate: false, embeds, images: null });

  it("is a picture in a file that holds its images", () => {
    const out = made(true);
    const data = /\n\n!\[[^\][]+\]\(data:image\/png;base64,([A-Za-z0-9+/=]+)\)\n\n\*Figure 1/.exec(out)?.[1];
    expect(atob(data ?? "").slice(1, 4)).toBe("PNG");
    expect(out).not.toContain("```");
    expect(out).toContain("After.");
  });

  it("is characters in the others, with none of its strokes", () => {
    const out = made(false);
    expect(out).toMatch(/```text\n[^`]*[\u2801-\u28ff]/);
    expect(out).not.toMatch(/── source ──|^pen /m);
    expect(out).not.toContain("data:image");
  });
});
