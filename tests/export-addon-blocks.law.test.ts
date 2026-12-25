// @vitest-environment jsdom
// Law: no export shows an add-on block's source (src/addons/export-blocks.ts).
// Every export format and Markdown target is run on a document with an
// add-on's block: each shows its picture, its link, or its text drawing.
// A format added later fails here until it says how it shows blocks.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
import JSZip from "jszip";
import { forPandoc } from "../src/pandoc";
import { BLOCK_FORM, FORMATS, embedImagesInHtml } from "../src/export";
import { blockKey, pictureSize, placeBlocks, readDrawings, type Drawings } from "../src/addons/export-blocks";
import { TARGETS, compatFor } from "../src/format/targets";
import { buildDocument } from "../src/print";
import { exportMarkdown } from "../cli/core";

// A block of some add-on's: its source has a line no drawing has.
const SOURCE = "kind: bar\nSECRET-SOURCE-LINE,1";
const FILE = `# Report\n\nText.\n\n\`\`\`widget\nA bar of 1\n── source ──\n${SOURCE}\n\`\`\`\n\n*Figure 1.* The widget.\n`;
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" width="300" height="150" viewBox="0 0 600 300"><rect width="600" height="300"/></svg>';
// 1x1 PNG.
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const LINK = "https://charts.example/widget.png";

const full: Drawings = new Map([[blockKey("widget", SOURCE), { svg: SVG, png: PNG, link: LINK, text: "A bar of 1" }]]);
const none: Drawings = new Map();

/** The export in `format`, as the export window makes it. */
async function exported(format: keyof typeof BLOCK_FORM, drawings: Drawings, addonLinks = true): Promise<string> {
  const form = BLOCK_FORM[format]({ addonLinks });
  let images = new Map<string, string>();
  const md = exportMarkdown(FILE, "apa", { ...compatFor("standard"), addonLinks }, (m) => {
    const p = placeBlocks(m, ["widget"], drawings, form);
    images = p.images;
    return p.md;
  });
  if (format === "markdown") return md;
  if (format === "other") return forPandoc(md, { authorDate: true, embeds: true, images });
  if (format === "word") {
    const { markdownToWord } = await import("../src/word");
    const bytes = await markdownToWord(md, {
      title: "Report",
      paper: { width: 210, height: 297 },
      image: async (url) => (images.has(url) ? { bytes: Uint8Array.from(atob(images.get(url)!.split(",")[1]!), (c) => c.charCodeAt(0)) } : null),
    });
    return (await JSZip.loadAsync(bytes)).file("word/document.xml")!.async("string");
  }
  return embedImagesInHtml(buildDocument(md, { title: "Report", preset: "simplesaurus", paper: null, authorDate: false }), images);
}

describe("add-ons' blocks in exports", () => {
  it("says how every format shows them", () => {
    expect(FORMATS.map((f) => f.id).filter((id) => id !== "simplesaurus").sort()).toEqual(Object.keys(BLOCK_FORM).sort());
  });

  for (const format of Object.keys(BLOCK_FORM) as (keyof typeof BLOCK_FORM)[]) {
    it(`${format}: the picture when drawn, the text drawing when not, never the source`, async () => {
      const drawn = await exported(format, full);
      const plain = await exported(format, none);
      for (const out of [drawn, plain]) expect(out).not.toContain("SECRET-SOURCE-LINE");
      expect(plain).toContain("A bar of 1");
      if (format === "markdown") expect(drawn).toContain(`![A bar of 1](${LINK})`);
      if (format === "html" || format === "pdf") expect(drawn).toContain('src="data:image/svg+xml;base64,');
      if (format === "word") expect(drawn).toContain("<w:drawing>");
      if (format === "other") expect(drawn).toContain("](data:image/png;base64,");
    });
  }

  it("Markdown with its citations as [@key] shows them the same way", () => {
    const out = exportMarkdown(FILE, "apa", { ...compatFor("pandoc") }, (m) => placeBlocks(m, ["widget"], full, "link").md);
    expect(out).toContain(`![A bar of 1](${LINK})`);
    expect(out).not.toContain("SECRET-SOURCE-LINE");
  });

  it("Markdown without links, and for every target, shows the text drawing", async () => {
    expect(await exported("markdown", full, false)).toContain("```text\nA bar of 1\n```");
    for (const t of TARGETS) {
      const md = exportMarkdown(FILE, "apa", t.compat, (m) => placeBlocks(m, ["widget"], full, BLOCK_FORM.markdown(t.compat)).md);
      expect(md, t.id).not.toContain("SECRET-SOURCE-LINE");
    }
  });

  it("reads each block once, asks for what the export wants, and skips what can't be drawn", async () => {
    const asked: string[][] = [];
    const twice = `${FILE}\n\`\`\`widget\n${SOURCE}\n\`\`\`\n\n\`\`\`widget\nbroken\n\`\`\`\n`;
    const d = await readDrawings(twice, ["widget"], async (_l, source, want) => (asked.push(want), source === "broken" ? { error: "no" } : { svg: SVG }), ["png"]);
    expect(asked).toEqual([["png"], ["png"]]);
    expect([...d.keys()]).toEqual([blockKey("widget", SOURCE)]);
  });

  it("knows a drawing's size, for Word to show a sharp PNG at it", () => {
    expect(pictureSize({ svg: SVG })).toEqual({ width: 300, height: 150 });
    expect(pictureSize({ svg: '<svg viewBox="0 0 80 40">' })).toEqual({ width: 80, height: 40 });
    expect(pictureSize({ png: PNG })).toBeNull();
  });

  it("never writes a link that isn't https, or would end the Markdown link", () => {
    const bad: Drawings = new Map([[blockKey("widget", SOURCE), { link: "javascript:alert(1)", text: "A bar of 1" }]]);
    const odd: Drawings = new Map([[blockKey("widget", SOURCE), { link: "https://x.example/a) b", text: "A bar of 1" }]]);
    for (const d of [bad, odd]) expect(placeBlocks(FILE, ["widget"], d, "link").md).toContain("```text\nA bar of 1\n```");
  });
});
