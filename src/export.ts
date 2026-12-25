// The Export window: choose a format and options, see exactly what will be
// exported, then copy it, save it as a file, or print it (to PDF).
//
//   Markdown            clean Markdown for other tools: in-text citations
//                       written out, no Simplesaurus data, notes left out;
//                       settings: Pandoc or Quarto figures, plain characters
//                       for diagrams, embedded images.
//   Simplesaurus Markdown  the file exactly as Simplesaurus saves it
//   HTML                a standalone web page
//   PDF                 the web page, printed (the print dialog saves PDFs)
//   Word                a .docx (word.ts), for Word, Google Docs and Pages
//   Other formats       EPUB, OpenDocument, LaTeX…, where Pandoc is installed (pandoc.ts)
//
// Styles (print.ts) decide the look at export time, the same for every
// document: Simplesaurus, Academic, School, Report, Book, Compact. Word files
// take the style's font, size, line spacing and margins. Text sets those
// over any style (an assignment's "12 pt Times New Roman, double-spaced"),
// and the line under it says what the export will have.
//
// Three panels: Format, Settings (the format's own settings first, then the
// shared ones, so none needs scrolling to find), and Preview.

import { invoke } from "@tauri-apps/api/core";
import { STYLES, isAuthorDate, type CitationStyle } from "./citestyle";
import { PRESETS, buildDocument, fontsWanted, presetText, type PaperSpec, type PresetId, type PrintMaths } from "./print";
import { LINE_SPACINGS, MARGINS, TEXT_FONTS, TEXT_SIZES, fontById, marginsText, spacingText, wordSpacing, type TextSettings } from "./text-settings";
import { mayHaveMaths } from "./format/maths";
import { exportMaths } from "./maths-render";
import { exportFontsCss } from "./export-fonts";
import { toast, openOverlay, fromHtml, onPress } from "./ui";
import { isLocal } from "./local-images";
import { addonBlocksIn } from "./addons/file-form";
import { pictureSize, placeBlocks, readDrawings, type BlockForm, type DrawBlock, type Drawings } from "./addons/export-blocks";
import { BIB_MARK } from "./format/csl";
import { PANDOC_EXPORTS, forPandoc, lookForPandoc, pandocNow } from "./pandoc";
import { COMPAT_KEYS, TARGETS, applies, compatFor, forTarget, targetOf, type Compat, type Target } from "./format/targets";

export { PRESETS };

export type ExportFormat = "markdown" | "simplesaurus" | "html" | "pdf" | "word" | "other";

/** With Markdown's settings for where it's going (format/targets.ts). */
export interface ExportOptions extends Compat {
  format: ExportFormat;
  /** Markdown: the target last chosen in For (Obsidian and Standard
   *  Markdown have the same settings, so the settings can't say which). */
  target?: Target;
  /** Markdown with citations as [@key]: the sources in a .bib file saved
   *  beside it, or in its own front matter. */
  sources: "beside" | "inside";
  /** Other formats: which (pandoc.ts PANDOC_EXPORTS). */
  other: string;
  style: CitationStyle;
  /** Pending suggestions: as before them, or applied. */
  suggestions: "original" | "accepted";
  /** In A4 layouts: an empty line at each page break (Markdown), or a page
   *  break (HTML, PDF). */
  pageBreaks: boolean;
  /** Drawings made by hand keep their strokes, to be drawn on a page (all
   *  but Markdown; worked out from the format). */
  ink?: boolean;
  /** HTML and PDF: the look (see PRESETS). */
  preset: PresetId;
  /** PDF: the paper. "document" follows the document's page layout. */
  paper: Paper;
  /** Markdown: images from this computer written into the text (base64),
   *  so the file works on its own. HTML and PDF always have them. */
  embedImages: boolean;
  /** HTML, PDF and Word: font, size, line spacing and margins over the
   *  style's (each unset keeps the style's). */
  text: TextSettings;
}

export type Paper = "document" | "a4" | "a4-landscape" | "a4-book" | "letter" | "trade" | "a5";
/** A document's page layouts as paper ("page" and "full" have none). */
type DocLayout = "page" | "full" | "a4" | "a4-landscape" | "a4-book";

const PAPERS: (PaperSpec & { id: Exclude<Paper, "document"> })[] = [
  { id: "a4", name: "A4 portrait", width: 210, height: 297 },
  { id: "a4-landscape", name: "A4 landscape", width: 297, height: 210 },
  // Facing pages, as a book is printed: the inner and outer margins swap.
  { id: "a4-book", name: "A4 book (facing pages)", width: 210, height: 297, mirrored: true },
  { id: "letter", name: "US Letter", width: 215.9, height: 279.4 },
  // Book sizes: a trade book, and the smaller A5, both as facing pages.
  { id: "trade", name: "Book page, 6 × 9 in (facing pages)", width: 152.4, height: 228.6, mirrored: true },
  { id: "a5", name: "A5 (facing pages)", width: 148, height: 210, mirrored: true },
];

/** The paper for an export: the chosen one, or the document's layout
 *  (A4 portrait for a document without pages; the Book style's own page). */
function paperFor(paper: Paper, layout: DocLayout, preset?: PresetId): PaperSpec {
  const id = paper === "document" ? (preset === "book" ? "trade" : layout === "page" || layout === "full" ? "a4" : layout) : paper;
  return PAPERS.find((p) => p.id === id) ?? PAPERS[0];
}

export interface ExportSource {
  title: string;
  paged: boolean;
  /** The document's page layout. */
  layout: DocLayout;
  /** The style the document stores for its exports (format/meta.ts
   *  "export"), if one was chosen for it; and how to store the one chosen
   *  now. A document that stores none uses this computer's last choice. */
  style?: string | null;
  setStyle?: (preset: PresetId) => void;
  /** Clean Markdown under these options. With `citeKeys`, its front matter
   *  names the sources' file `bibliography`, or (none) holds them. */
  markdown(o: ExportOptions & { bibliography?: string }): string;
  /** The document's sources as a BibTeX file (none: they go in the Markdown). */
  bibtex?(): string;
  /** The file as Simplesaurus saves it. */
  file(): string;
  /** Add-ons that draw blocks: their languages, and how to ask for a
   *  block's drawing (addons/export-blocks.ts), for every export to show. */
  addons?: { languages: string[]; draw: DrawBlock };
  /** The document's id in the library (its images are beside it). */
  doc?: string;
}

// ------------------------------------------------- images from this computer

/** An image in Markdown: ![alt](src "title"), its address in group 2. */
const IMAGE = /(!\[[^\]]*\]\(\s*<?)([^)\s>]+)(>?(?:\s+"[^"]*")?\s*\))/g;

/** The local images (links beside the document) in `md`, each once. */
export const localImages = (md: string) => [...new Set([...md.matchAll(IMAGE)].map((m) => m[2]).filter(isLocal))];

/** `md` with each local image whose data is in `data` written in place. */
export const embedImages = (md: string, data: Map<string, string>) => md.replace(IMAGE, (all, a: string, src: string, b: string) => (data.has(src) ? `${a}${data.get(src)}${b}` : all));

/** An HTML page with each local image's data in its <img> tag (after the
 *  Markdown is turned into HTML, which drops data addresses from links). */
export const embedImagesInHtml = (html: string, data: Map<string, string>) =>
  html.replace(/(<img\b[^>]*?\bsrc=")([^"]+)(")/g, (all, a: string, src: string, b: string) => {
    const key = [src, decodeURI(src)].find((k) => data.has(k));
    return key ? `${a}${data.get(key)}${b}` : all;
  });

// ------------------------------------------------- add-ons' drawings

/** An SVG drawn as PNG, as base64, at twice its size so it prints sharp:
 *  for Word, which takes no SVG, when the add-on gave no PNG of its own. */
async function pngOf(svg: string): Promise<string | null> {
  const img = new Image();
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await img.decode();
  const width = img.naturalWidth || 600;
  const height = img.naturalHeight || 400;
  const canvas = document.createElement("canvas");
  [canvas.width, canvas.height] = [width * 2, height * 2];
  const g = canvas.getContext("2d");
  if (!g) return null;
  g.drawImage(img, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/png").split(",")[1] ?? null;
}

/** How each format shows add-ons' blocks (addons/export-blocks.ts): never
 *  as their source, except in the file as Simplesaurus saves it. */
export const BLOCK_FORM: Record<Exclude<ExportFormat, "simplesaurus">, (o: { addonLinks: boolean }) => BlockForm> = {
  markdown: (o) => (o.addonLinks ? "link" : "text"),
  html: () => "svg",
  pdf: () => "svg",
  word: () => "png",
  // (Where the file can't hold pictures, `forOther` has their text.)
  other: () => "png",
};

/** Each add-on block's drawing in `md`, with a PNG for every one that has
 *  only an SVG. */
async function readAddonDrawings(md: string, addons: NonNullable<ExportSource["addons"]>): Promise<Drawings> {
  const drawn = await readDrawings(md, addons.languages, addons.draw);
  for (const r of drawn.values()) {
    if (r.png || !r.svg) continue;
    const png = await pngOf(r.svg).catch(() => null);
    if (png) r.png = png;
  }
  return drawn;
}

/** The text base64 adds for images of `bytes` bytes ("data:image/png;base64," included). */
export const embeddedSize = (bytes: number, count: number) => Math.ceil(bytes / 3) * 4 + count * 30;

/** 1.4 MB, 820 KB. */
export const sizeText = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

/** Read each local image of document `doc` as a data address; sizes in bytes. */
async function readImages(doc: string, srcs: string[]): Promise<{ data: Map<string, string>; bytes: number; missing: number }> {
  const data = new Map<string, string>();
  let bytes = 0;
  let missing = 0;
  for (const src of srcs) {
    try {
      const buf = await invoke<ArrayBuffer>("image_read", { doc, src });
      bytes += buf.byteLength;
      const ext = (/\.([a-z0-9]+)$/i.exec(src)?.[1] ?? "png").toLowerCase();
      const type = ext === "svg" ? "image/svg+xml" : ext === "jpg" ? "image/jpeg" : `image/${ext}`;
      const url = await new Promise<string>((done, fail) => {
        const r = new FileReader();
        r.onload = () => done(String(r.result));
        r.onerror = () => fail(r.error);
        r.readAsDataURL(new Blob([buf], { type }));
      });
      data.set(src, url);
    } catch {
      missing++;
    }
  }
  return { data, bytes, missing };
}

export const FORMATS: { id: ExportFormat; name: string; hint: string; ext: string; mime: string }[] = [
  { id: "markdown", name: "Markdown", hint: "For other tools: citations written out, no Simplesaurus data, notes left out.", ext: "md", mime: "text/markdown" },
  { id: "simplesaurus", name: "Simplesaurus Markdown", hint: "The file exactly as Simplesaurus saves it, with notes, suggestions and diagram sources.", ext: "md", mime: "text/markdown" },
  { id: "html", name: "HTML", hint: "A standalone web page.", ext: "html", mime: "text/html" },
  { id: "pdf", name: "PDF", hint: "Download it as a file, or print it.", ext: "pdf", mime: "application/pdf" },
  { id: "word", name: "Word", hint: "A .docx to edit in Word, Google Docs or Pages, with its citations as footnotes.", ext: "docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  // Shown where Pandoc is installed; the file's own kind is chosen in Settings.
  { id: "other", name: "Other formats", hint: "EPUB, OpenDocument, LaTeX and more, made by Pandoc.", ext: "", mime: "" },
];

/** The bytes of a data address (an image read for export). */
function dataBytes(url: string): Uint8Array {
  const bin = atob(url.slice(url.indexOf(",") + 1));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** Bytes as base64 (in pieces: one call with millions of arguments fails). */
function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Markdown's settings for where it's going, each with its tick box's class. */
const COMPAT: Record<keyof Compat, { cls: string; name: string; hint: string }> = {
  pandoc: { cls: "export-pandoc", name: "Pandoc or Quarto figures", hint: "{#fig-id} on each, references as @fig-id" },
  citeKeys: { cls: "export-cite-keys", name: "Citations as [@key]", hint: "with the sources as data, in place of footnotes; Pandoc or Quarto writes them in any style" },
  plainDiagrams: { cls: "export-plain", name: "Diagrams in plain characters", hint: ". ' - | &gt; for lines some code fonts lack" },
  tablesAsLists: { cls: "export-tables", name: "Tables as lists", hint: "" },
  footnotesAsList: { cls: "export-notes", name: "References as a list", hint: "at the end, in place of footnotes" },
  mathsAsCode: { cls: "export-maths", name: "Maths as code", hint: "" },
  imagesAsLinks: { cls: "export-links", name: "Images as links", hint: "" },
  shallowHeadings: { cls: "export-headings", name: "Headings to level 3", hint: "deeper ones bold; no horizontal lines" },
  underlinedHeadings: { cls: "export-underlined", name: "Headings underlined", hint: "the first two levels as a line with = or - under it" },
  plainTasks: { cls: "export-tasks", name: "Tick boxes as ☐ and ☑", hint: "" },
  noFrontMatter: { cls: "export-front", name: "Leave out the properties (front matter)", hint: "" },
  addonLinks: { cls: "export-addon-links", name: "Add-ons' pictures as web links", hint: "where the add-on has one (QuickChart's carries the graph's data in it); otherwise as text" },
};

// Markdown's own settings. Each format's own settings come first in the
// Settings panel, above the shared ones: lower down, people didn't scroll to find them.
// "For" picks the settings a target needs; each can still be changed, and
// only those that would change this document are shown.
const MARKDOWN_OPTIONS = `
  <div class="export-md">
    <label class="field export-target">For
      <select class="export-target-select">${TARGETS.map((t) => `<option value="${t.id}">${t.name}</option>`).join("")}<option value="custom" hidden>Your own settings</option></select>
    </label>
    <p class="export-target-hint"></p>
    ${COMPAT_KEYS.map((k) => `<label class="check ${COMPAT[k].cls}"><input type="checkbox" class="${COMPAT[k].cls}-input" data-key="${k}"><span>${COMPAT[k].name}${COMPAT[k].hint ? `<small>${COMPAT[k].hint}</small>` : ""}</span></label>`).join("")}
    <label class="field export-sources" hidden>Sources
      <select class="export-sources-select">
        <option value="beside">In a .bib file beside it</option>
        <option value="inside">In the file itself</option>
      </select>
    </label>
    <div class="export-images" hidden>
      <p class="export-images-warning"></p>
      <label class="check"><input type="checkbox" class="export-embed-input"><span>Embed images in the text<small class="export-embed-size"></small></span></label>
    </div>
  </div>`;

/** The names in a CSS font list, without the generic family at its end. */
const fontNames = (stack: string) =>
  stack
    .split(",")
    .map((f) => f.trim().replace(/^["']|["']$/g, ""))
    .filter((f) => !/^(serif|sans-serif|monospace|cursive|fantasy|system-ui)$/.test(f));

const installed = new Map<string, boolean>();
/** Whether this computer has the font `name`: text in it measures
 *  differently from the generic families it would fall back to. (No
 *  canvas, as in tests: taken as there.) */
function hasFont(name: string): boolean {
  if (installed.has(name)) return installed.get(name)!;
  let found = true;
  const c = typeof CanvasRenderingContext2D === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (c) {
    const sample = "mmmmmmmmmmlliWWQ@0123 Rgy";
    found = ["monospace", "serif", "sans-serif"].some((base) => {
      c.font = `40px ${base}`;
      const w = c.measureText(sample).width;
      c.font = `40px "${name}", ${base}`;
      return c.measureText(sample).width !== w;
    });
  }
  installed.set(name, found);
  return found;
}

/** The first font in a CSS font list this computer has (what a PDF made
 *  here is set in), or null for the generic family. */
const firstInstalled = (stack: string) => fontNames(stack).find(hasFont) ?? null;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** `start`: the format to open on, where the user asked for one (Ctrl+P asks
 *  for a PDF); otherwise the one last used. */
export function openExportDialog(src: ExportSource, citations: { style: CitationStyle; setStyle: (style: CitationStyle) => void }, start?: ExportFormat) {
  let remembered: Partial<ExportOptions> = {};
  try {
    remembered = JSON.parse(localStorage.getItem("simplesaurus:export") ?? "{}");
  } catch {
    /* no stored choice */
  }
  // Pandoc or Quarto was a format of its own: a choice remembered from then is Markdown with the option on.
  if ((remembered.format as string) === "pandoc") remembered = { ...remembered, format: "markdown", pandoc: true };
  // Citations as [@key] came later than its figures: the target has both.
  if (remembered.pandoc && remembered.citeKeys === undefined) remembered = { ...remembered, citeKeys: true };
  const o: ExportOptions = { format: "markdown", sources: "beside", other: "epub", suggestions: "original", pageBreaks: src.paged, preset: "simplesaurus", embedImages: false, ...compatFor("standard"), ...remembered, style: citations.style, text: typeof remembered.text === "object" && remembered.text ? { ...remembered.text } : {}, paper: "document" };
  if (start) o.format = start;
  const others = () => PANDOC_EXPORTS.filter((x) => pandocNow().exports.includes(x.id));
  if (!FORMATS.some((f) => f.id === o.format)) o.format = "markdown";
  // The document's own style comes before the one last used here.
  if (PRESETS.some((p) => p.id === src.style)) o.preset = src.style as PresetId;
  if (!PRESETS.some((p) => p.id === o.preset)) o.preset = "simplesaurus";
  if (!src.paged) o.pageBreaks = false;

  const dialog = fromHtml(`
    <div class="dialog export-dialog" role="dialog" aria-label="Export">
      <header class="dialog-head"><h2>Export</h2></header>
      <div class="export-body">
        <div class="export-options export-formats">
          <fieldset><legend>Format</legend>${FORMATS.map((f) => `<label class="export-format" data-format="${f.id}"><input type="radio" name="format" value="${f.id}"><span><b>${f.name}</b><small>${f.hint}</small></span></label>`).join("")}</fieldset>
        </div>
        <div class="export-options export-settings">
          <div class="export-heading">Settings</div>
          <p class="export-nothing" hidden>Nothing to set: the file is exported exactly as Simplesaurus saves it.</p>
          ${MARKDOWN_OPTIONS}
          <label class="field export-other">File type
            <select class="export-other-select"></select>
          </label>
          <fieldset class="export-presets"><legend>Style</legend><div class="export-preset-list">${PRESETS.map((p) => `<button type="button" class="export-preset" data-preset="${p.id}" title="${esc(p.hint)}"><b>${p.name}</b><small>${esc(p.hint)}</small></button>`).join("")}</div></fieldset>
          <fieldset class="export-text"><legend>Text</legend>
            <div class="export-text-grid">
              <label class="field">Font<select class="export-font-select" data-text="font"><option value="">Style's</option>${TEXT_FONTS.map((f) => `<option value="${f.id}">${f.name}</option>`).join("")}</select></label>
              <label class="field">Size<select class="export-size-select" data-text="size"><option value="">Style's</option>${TEXT_SIZES.map((n) => `<option value="${n}">${n} pt</option>`).join("")}</select></label>
              <label class="field">Line spacing<select class="export-spacing-select" data-text="spacing"><option value="">Style's</option>${LINE_SPACINGS.map((l) => `<option value="${l.value}">${l.name}</option>`).join("")}</select></label>
              <label class="field export-margin">Margins<select class="export-margin-select" data-text="margin"><option value="">Style's</option>${MARGINS.map((m) => `<option value="${m.value}">${m.name}</option>`).join("")}</select></label>
            </div>
            <p class="export-text-summary"></p>
            <p class="export-text-warning" hidden></p>
          </fieldset>
          <label class="field export-paper">Paper
            <select class="export-paper-select">
              <option value="document">As the document: ${esc(src.layout === "page" || src.layout === "full" ? "no pages, so A4 portrait" : paperFor("document", src.layout).name)}</option>
              ${PAPERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}
            </select>
          </label>
          <label class="field export-style">Citation style (all documents)
            <select class="export-style-select">${STYLES.map((s) => `<option value="${s.id}">${s.name} — ${esc(s.example)}</option>`).join("")}</select>
          </label>
          <label class="field export-suggestions">Suggestions
            <select class="export-suggestions-select">
              <option value="original">As before the suggestions</option>
              <option value="accepted">With all suggestions applied</option>
            </select>
          </label>
          <label class="check export-breaks"><input type="checkbox" class="export-breaks-input"> Page breaks <small>(A4 layout: an empty line in Markdown, a new page in HTML and PDF)</small></label>
        </div>
        <div class="export-preview-wrap">
          <div class="export-preview-head"><span class="export-preview-title">Preview</span><span class="export-size"></span></div>
          <pre class="export-preview" tabindex="0"></pre>
          <iframe class="export-frame" title="Preview" sandbox="allow-scripts allow-modals"></iframe>
        </div>
      </div>
      <footer class="dialog-foot">
        <span class="dialog-note"></span>
        <span class="spacer"></span>
        <button class="ghost cancel">Close</button>
        <button class="ghost copy">Copy</button>
        <button class="ghost print" hidden>Print…</button>
        <button class="primary go">Save as…</button>
      </footer>
    </div>`);
  const $ = <T extends HTMLElement>(sel: string) => dialog.querySelector<T>(sel)!;
  let close = () => {};
  const pre = $(".export-preview");
  const frame = $<HTMLIFrameElement>(".export-frame");
  const size = $(".export-size");
  const styleSel = $<HTMLSelectElement>(".export-style-select");
  const otherSel = $<HTMLSelectElement>(".export-other-select");
  const paperSel = $<HTMLSelectElement>(".export-paper-select");
  const asDocument = paperSel.options[0].textContent ?? "";
  const sugSel = $<HTMLSelectElement>(".export-suggestions-select");
  const breaks = $<HTMLInputElement>(".export-breaks-input");
  const copyBtn = $<HTMLButtonElement>(".copy");
  const go = $<HTMLButtonElement>(".go");
  const printBtn = $<HTMLButtonElement>(".print");
  const note = $(".dialog-note");

  /** The export's text: Markdown, or the HTML page (for HTML and PDF). */
  /** The options as the Markdown is built: the editor's page breaks only
   *  fit the document's own paper, so a different paper drops them; the
   *  Pandoc setting is Markdown's alone. */
  const effective = (): ExportOptions => ({
    ...o,
    pageBreaks: o.pageBreaks && o.format !== "word" && !(o.format === "pdf" && o.paper !== "document" && o.paper !== src.layout),
    // A Markdown setting: HTML and PDF are made from Markdown too, and
    // Quarto's {#fig-id} and @fig-id would show in the page as written.
    pandoc: o.pandoc && o.format === "markdown",
    citeKeys: o.citeKeys && o.format === "markdown",
    ink: o.format !== "markdown",
  });
  const base = src.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "document";
  /** Whether Markdown is saved with its sources in a file beside it. */
  const beside = () => o.format === "markdown" && o.citeKeys && o.sources === "beside" && !!src.bibtex && shown.has("citeKeys");
  /** The Markdown for Pandoc to make the chosen file of. */
  const forOther = () => {
    const embeds = !!PANDOC_EXPORTS.find((x) => x.id === o.other)?.embeds;
    const { md, images: pictures } = placed(src.markdown(effective()), embeds ? BLOCK_FORM.other(o) : "text");
    return forPandoc(md, { authorDate: isAuthorDate(o.style), embeds, images: withImages(pictures) });
  };
  // Images from this computer: read once, then written into HTML and PDF,
  // and into Markdown when asked.
  const first = src.markdown(effective());
  const linked = src.doc ? localImages(first) : [];
  // The settings that would change this document; the others are hidden.
  const plain = src.markdown({ ...effective(), pandoc: false, citeKeys: false });
  const shown = applies(plain);
  for (const k of ["pandoc", "citeKeys"] as const) if (src.markdown({ ...effective(), pandoc: false, citeKeys: false, [k]: true }) === plain) shown.delete(k);
  let images: Awaited<ReturnType<typeof readImages>> | null = null;
  // Add-ons' drawings, read once like the images: each format shows its
  // blocks as it can (addons/export-blocks.ts), never as their source.
  let drawings: Drawings = new Map();
  const languages = src.addons?.languages ?? [];
  const hasBlocks = addonBlocksIn(first, languages).length > 0;
  if (hasBlocks) shown.add("addonLinks");
  const placed = (md: string, form: Parameters<typeof placeBlocks>[3]) => placeBlocks(md, languages, drawings, form);
  /** The images a page or file needs: this computer's, and the drawings'. */
  const withImages = (more: Map<string, string>) => (more.size ? new Map([...(images?.data ?? []), ...more]) : (images?.data ?? null));
  // Maths, drawn by KaTeX with its fonts written into the page: loaded once,
  // for a document with maths (till then the preview shows its TeX).
  let maths: PrintMaths | null = null;
  // Saving and copying wait for them.
  let reading: Promise<void> = Promise.resolve();
  // The fonts a page carries with it (export-fonts.ts), by the families a
  // style and text ask for: read the first time each set is shown (till
  // then the preview is in the computer's own fonts), and waited for
  // before a file is made.
  const fontsRead = new Map<string, string>();
  const pageFonts = (md: string, preset: PresetId, text: TextSettings | undefined): string | undefined => {
    const wanted = fontsWanted(md, preset, text);
    const key = wanted.join("|");
    if (!wanted.length || fontsRead.has(key)) return fontsRead.get(key) || undefined;
    fontsRead.set(key, "");
    const read = exportFontsCss(wanted, md)
      .then((css) => {
        fontsRead.set(key, css);
        if (css && dialog.isConnected) refresh();
      })
      .catch(() => {});
    reading = Promise.all([reading, read]).then(() => {});
    return undefined;
  };
  /** The text a Word file has: the style's, in the nearest font Word has,
   *  under what Text sets. */
  const wordText = (): TextSettings => {
    const p = presetText(o.preset);
    return { font: o.text.font ?? p.word, size: o.text.size ?? p.size, spacing: o.text.spacing ?? wordSpacing(p.leading), margin: o.text.margin };
  };
  /** What the export's text will be, in the words an assignment uses:
   *  "Times New Roman, 12 pt, double-spaced, 1 inch (2.54 cm) margins".
   *  A PDF is set here, so it names the font this computer has. */
  const textSummary = (): { text: string; warning: string } => {
    const p = presetText(o.preset);
    const word = o.format === "word";
    const t = word ? wordText() : o.text;
    const chosen = fontById(t.font);
    const stack = chosen?.stack ?? p.stack;
    let font = chosen?.name ?? fontNames(stack)[0];
    let warning = "";
    if (o.format === "pdf") {
      const used = firstInstalled(stack);
      if (chosen && used !== chosen.name)
        warning = used
          ? `${chosen.name} isn't on this computer, so the PDF uses ${used}, which has the same letter widths. To have ${chosen.name} itself, install it, or export to Word.`
          : `${chosen.name} isn't on this computer, so the PDF uses another ${chosen.generic} font. Install ${chosen.name}, or export to Word.`;
      font = used ?? `a ${chosen?.generic ?? "standard"} font`;
    }
    const size = t.size ?? p.size;
    const spacing = spacingText(t.spacing ?? wordSpacing(p.leading));
    const margins = o.format === "html" ? "" : `, ${marginsText(t.margin ? [t.margin] : p.margins)}`;
    return { text: `${font}, ${size} pt, ${spacing}${margins}.`, warning };
  };
  /** `alone`: text that goes without a file beside it (copied). */
  const output = (alone = false): string => {
    if (o.format === "simplesaurus") return src.file();
    const source = src.markdown({ ...effective(), ...(beside() && !alone ? { bibliography: `${base}.bib` } : {}) });
    if (o.format === "markdown") {
      const text = forTarget(placed(source, BLOCK_FORM.markdown(o)).md, o, { authorDate: isAuthorDate(o.style) });
      return images && o.embedImages && !o.imagesAsLinks ? embedImages(text, images.data) : text;
    }
    const { md, images: pictures } = placed(source, BLOCK_FORM[o.format](o));
    // PDF: the document lays out its own pages (print.ts); the preview is
    // the same document, so what is printed is what was shown. Word: the
    // page as a guide (Word uses its own fonts and spacing).
    const preset = o.format === "word" || o.format === "other" ? "simplesaurus" : o.preset;
    // (Word's margins are the file's, not the guide page's.)
    const { margin: _wordMargin, ...wordsText } = wordText();
    const text: TextSettings = o.format === "word" ? wordsText : o.format === "other" ? {} : o.text;
    const fonts = pageFonts(md, preset, text);
    const page = buildDocument(md, { title: src.title, preset, paper: o.format === "pdf" ? paperFor(o.paper, src.layout, o.preset) : null, authorDate: isAuthorDate(o.style), preview: o.format === "pdf", maths, text, ...(fonts ? { fonts } : {}) });
    // HTML and PDF have their images in them: there's nowhere else to find them.
    const data = withImages(pictures);
    return data ? embedImagesInHtml(page, data) : page;
  };

  const refresh = () => {
    const f = FORMATS.find((x) => x.id === o.format)!;
    dialog.querySelectorAll<HTMLInputElement>("input[name=format]").forEach((r) => (r.checked = r.value === o.format));
    styleSel.value = o.style;
    sugSel.value = o.suggestions;
    breaks.checked = o.pageBreaks;
    // Options that don't apply to the format are hidden.
    $(".export-style").hidden = o.format === "simplesaurus" || (o.format === "markdown" && o.citeKeys);
    $(".export-other").hidden = o.format !== "other";
    otherSel.value = o.other;
    $(".export-sources").hidden = !o.citeKeys || !src.bibtex || !shown.has("citeKeys");
    $<HTMLSelectElement>(".export-sources-select").value = o.sources;
    $(".export-suggestions").hidden = o.format === "simplesaurus";
    $(".export-breaks").hidden = o.format === "simplesaurus" || o.format === "word" || o.format === "other" || !src.paged;
    $(".export-nothing").hidden = o.format !== "simplesaurus";
    // Styles are for the formats that have a look: HTML, PDF and Word.
    const looks = o.format === "html" || o.format === "pdf" || o.format === "word";
    $(".export-presets").hidden = !looks;
    $(".export-text").hidden = !looks;
    $(".export-margin").hidden = o.format === "html";
    dialog.querySelectorAll<HTMLSelectElement>("select[data-text]").forEach((sel) => (sel.value = String(o.text[sel.dataset.text as keyof TextSettings] ?? "")));
    if (looks) {
      const sum = textSummary();
      $(".export-text-summary").textContent = sum.text;
      $(".export-text-warning").textContent = sum.warning;
      $(".export-text-warning").hidden = !sum.warning;
    }
    $(".export-paper").hidden = o.format !== "pdf" && o.format !== "word";
    paperSel.value = o.paper;
    // "As the document" follows the style when it has a page of its own.
    paperSel.options[0].textContent = o.preset === "book" ? "As the style: a 6 × 9 in book page" : asDocument;
    // Markdown with images from this computer: say they're only linked, and
    // what writing them into the text would add.
    const n = linked.length;
    $(".export-md").hidden = o.format !== "markdown";
    const target: Target | "custom" = o.target && targetOf(o) === targetOf(compatFor(o.target)) ? o.target : (targetOf(o) ?? "custom");
    $<HTMLSelectElement>(".export-target-select").value = target;
    $(".export-target-hint").textContent = target === "custom" ? "Settings of your own choosing." : TARGETS.find((t) => t.id === target)!.hint;
    for (const k of COMPAT_KEYS) {
      // One that's on stays shown, so it can be turned off.
      $(`.${COMPAT[k].cls}`).hidden = !shown.has(k) && !o[k];
      $<HTMLInputElement>(`.${COMPAT[k].cls}-input`).checked = o[k];
    }
    $(".export-images").hidden = !n || o.imagesAsLinks;
    $(".export-images-warning").textContent = `This document has ${n === 1 ? "an image" : `${n} images`} from this computer. As links, ${n === 1 ? "it shows" : "they show"} only where the images folder goes with the file.`;
    $<HTMLInputElement>(".export-embed-input").checked = o.embedImages;
    $(".export-embed-size").textContent = !images
      ? "(working out the size…)"
      : `(adds about ${sizeText(embeddedSize(images.bytes, images.data.size))} of text${images.missing ? `; ${images.missing} couldn't be read and stay${images.missing === 1 ? "s" : ""} a link` : ""})`;
    dialog.querySelectorAll<HTMLElement>(".export-preset").forEach((b) => b.classList.toggle("chosen", b.dataset.preset === o.preset));
    const text = output();
    const rendered = o.format === "html" || o.format === "pdf" || o.format === "word" || o.format === "other";
    // Markdown is shown as the raw text that will be written; HTML and PDF
    // as the page.
    pre.hidden = rendered;
    frame.hidden = !rendered;
    // The PDF preview shows the page at the paper's width.
    if (rendered) frame.srcdoc = text;
    else pre.textContent = text;
    $(".export-preview-title").textContent = o.format === "word" ? "Preview: the content (Word lays out its own pages)" : o.format === "other" ? "Preview: the content (the file has its own look)" : rendered ? `Preview: the ${f.name === "PDF" ? "page to print" : "web page"}` : "Preview: the file's text";
    // Discord: a message holds 2,000 characters (4,000 with Nitro).
    // (A page's length is mostly the fonts it carries, which says nothing of the document.)
    size.textContent = o.format === "word" || rendered ? "" : `${text.length.toLocaleString()} characters${o.format === "markdown" && target === "discord" && text.length > 2000 ? ": more than one Discord message" : ""}`;
    copyBtn.hidden = o.format === "pdf" || o.format === "word" || o.format === "other";
    copyBtn.textContent = o.format === "html" ? "Copy HTML" : "Copy";
    // PDF: Download PDF (straight to a file) or Print… (the print dialog).
    go.textContent = o.format === "pdf" ? "Download PDF" : "Save as…";
    printBtn.hidden = o.format !== "pdf";
    try {
      const { style: _globalStyle, ...exportSettings } = o;
      localStorage.setItem("simplesaurus:export", JSON.stringify(exportSettings));
    } catch {
      /* fine */
    }
  };

  dialog.querySelectorAll<HTMLInputElement>("input[name=format]").forEach((r) =>
    r.addEventListener("change", () => {
      o.format = r.value as ExportFormat;
      refresh();
    }),
  );
  dialog.querySelectorAll<HTMLElement>(".export-preset").forEach((b) =>
    b.addEventListener("click", () => {
      o.preset = b.dataset.preset as PresetId;
      // The writer's choice for this document, kept in it.
      src.setStyle?.(o.preset);
      refresh();
    }),
  );
  paperSel.addEventListener("change", () => ((o.paper = paperSel.value as Paper), refresh()));
  styleSel.addEventListener("change", () => {
    o.style = styleSel.value as CitationStyle;
    citations.setStyle(o.style);
    refresh();
  });
  sugSel.addEventListener("change", () => ((o.suggestions = sugSel.value as ExportOptions["suggestions"]), refresh()));
  breaks.addEventListener("change", () => ((o.pageBreaks = breaks.checked), refresh()));
  dialog.querySelectorAll<HTMLSelectElement>("select[data-text]").forEach((sel) =>
    sel.addEventListener("change", () => {
      const key = sel.dataset.text as keyof TextSettings;
      o.text = { ...o.text, [key]: sel.value === "" ? undefined : key === "font" ? sel.value : Number(sel.value) };
      refresh();
    }),
  );
  otherSel.addEventListener("change", () => ((o.other = otherSel.value), refresh()));
  $<HTMLSelectElement>(".export-sources-select").addEventListener("change", (e) => ((o.sources = (e.target as HTMLSelectElement).value as ExportOptions["sources"]), refresh()));
  $<HTMLInputElement>(".export-embed-input").addEventListener("change", (e) => ((o.embedImages = (e.target as HTMLInputElement).checked), refresh()));
  dialog.querySelectorAll<HTMLInputElement>(".export-md input[data-key]").forEach((box) =>
    box.addEventListener("change", () => ((o[box.dataset.key as keyof Compat] = box.checked), refresh())),
  );
  $<HTMLSelectElement>(".export-target-select").addEventListener("change", (e) => {
    const t = (e.target as HTMLSelectElement).value;
    if (t !== "custom") Object.assign(o, compatFor(t as Target), { target: t });
    refresh();
  });

  copyBtn.addEventListener("click", async () => {
    await reading;
    await navigator.clipboard.writeText(output(true));
    toast(o.format === "html" ? "HTML copied" : "Markdown copied");
  });
  // The preview is the page: printing it prints what was shown. The frame
  // can't be reached into (no allow-same-origin), so the page prints itself
  // when asked (PREVIEW in print.ts), as it scales its sheet to fit.
  const print = () => frame.contentWindow?.postMessage("print", "*");
  printBtn.addEventListener("click", print);
  onPress(go, async () => {
    await reading;
    const f = FORMATS.find((x) => x.id === o.format)!;
    if (o.format === "other") {
      go.disabled = true;
      go.textContent = "Making the file…";
      try {
        const path = await invoke<string | null>("pandoc_export", { name: base, title: src.title, format: o.other, markdown: forOther() });
        if (!path) return;
        toast(`Exported to ${path}`);
        close();
      } catch (e) {
        note.textContent = String(e);
      } finally {
        go.disabled = false;
        go.textContent = "Save as…";
      }
      return;
    }
    if (o.format === "pdf") {
      const paper = paperFor(o.paper, src.layout, o.preset);
      const { md, images: pictures } = placed(src.markdown(effective()), BLOCK_FORM.pdf(o));
      const fonts = pageFonts(md, o.preset, o.text);
      const built = buildDocument(md, { title: src.title, preset: o.preset, paper, authorDate: isAuthorDate(o.style), preview: false, maths, text: o.text, ...(fonts ? { fonts } : {}) });
      const data = withImages(pictures);
      const html = data ? embedImagesInHtml(built, data) : built;
      go.disabled = true;
      go.textContent = "Making the PDF…";
      try {
        // The Save dialog is shown by the app itself (null: cancelled).
        const path = await invoke<string | null>("export_pdf", { html, name: `${base}.pdf`, widthMm: paper.width, heightMm: paper.height });
        if (!path) return;
        toast(`Saved ${path}`);
        close();
      } catch (e) {
        // Not on this system: the print dialog can save a PDF instead.
        if (String(e) === "unsupported") print();
        else note.textContent = String(e);
      } finally {
        go.disabled = false;
        go.textContent = "Download PDF";
      }
      return;
    }
    if (o.format === "word") {
      go.disabled = true;
      go.textContent = "Making the file…";
      try {
        // Loaded now, the first time a Word file is made: the library that
        // writes one is a quarter of a megabyte the editor has no use for
        // at launch (MAINTENANCE.md: Maths, What loads when).
        const { markdownToWord } = await import("./word");
        // Add-ons' blocks as PNGs, shown at their drawings' size.
        const { md, images: pictures } = placed(src.markdown(effective()), BLOCK_FORM.word(o));
        const sizes = new Map([...drawings].map(([key, r]) => [`${key}.png`, pictureSize(r)]));
        const data = withImages(pictures);
        const bytes = await markdownToWord(md, {
          title: src.title,
          paper: paperFor(o.paper, src.layout, o.preset),
          text: wordText(),
          margins: presetText(o.preset).margins,
          authorDate: isAuthorDate(o.style),
          image: async (url) => (data?.has(url) ? { bytes: dataBytes(data.get(url)!), ...(sizes.get(url) ? { size: sizes.get(url)! } : {}) } : null),
        });
        const path = await invoke<string | null>("save_export", { name: `${base}.docx`, filter: "Word document", extension: "docx", contents: base64(bytes), base64: true });
        if (!path) return;
        toast(`Exported to ${path}`);
        close();
      } catch (e) {
        note.textContent = String(e);
      } finally {
        go.disabled = false;
        go.textContent = "Save as…";
      }
      return;
    }
    try {
      const path = await invoke<string | null>("save_export", { name: `${base}.${f.ext}`, filter: f.name, extension: f.ext, contents: output(), ...(beside() && src.bibtex ? { beside: { name: `${base}.bib`, contents: src.bibtex(), mark: BIB_MARK } } : {}) });
      if (!path) return;
      toast(`Exported to ${path}`);
      close();
    } catch (e) {
      note.textContent = String(e);
    }
  });

  $(".cancel").addEventListener("click", () => close());
  close = openOverlay(dialog, { window: { kind: "export" } });
  // Other formats are there once Pandoc is known to be.
  const offerOthers = () => {
    const list = others();
    $('[data-format="other"]').hidden = !list.length;
    otherSel.replaceChildren(...list.map((x) => new Option(x.name, x.id)));
    if (list.length && !list.some((x) => x.id === o.other)) o.other = list[0]!.id;
    otherSel.value = o.other;
  };
  offerOthers();
  refresh();
  void lookForPandoc().then(() => {
    if (!dialog.isConnected) return;
    const was = o.other;
    offerOthers();
    if (o.format !== "other") return; // (The preview is as it was: a long document's takes seconds to draw.)
    // Remembered from when Pandoc was here.
    if (!others().length) o.format = "markdown";
    if (o.format !== "other" || o.other !== was) refresh();
  });
  if (src.doc && linked.length) {
    reading = readImages(src.doc, linked).then((r) => {
      images = r;
      if (dialog.isConnected) refresh();
    });
  }
  if (src.addons && hasBlocks) {
    const read = readAddonDrawings(first, src.addons).then((d) => {
      drawings = d;
      if (dialog.isConnected) refresh();
    });
    reading = Promise.all([reading, read]).then(() => {});
  }
  if (mayHaveMaths(src.markdown(effective()))) {
    const drawn = exportMaths()
      .then((m) => {
        maths = m;
        if (dialog.isConnected) refresh();
      })
      .catch(() => {});
    reading = Promise.all([reading, drawn]).then(() => {});
  }
  (dialog.querySelector<HTMLInputElement>("input[name=format]:checked") ?? go).focus();
}
