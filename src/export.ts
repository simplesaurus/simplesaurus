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
//
// Three panels: Format, Settings (the format's own settings first, then the
// shared ones, so none needs scrolling to find), and Preview.

import { invoke } from "@tauri-apps/api/core";
import { STYLES, isAuthorDate, type CitationStyle } from "./citestyle";
import { PRESETS, buildDocument, type PaperSpec, type PresetId, type PrintMaths } from "./print";
import { mayHaveMaths } from "./format/maths";
import { exportMaths } from "./maths-render";
import { toast, openOverlay, fromHtml, onPress } from "./ui";
import { isLocal } from "./local-images";
import { plainDiagrams } from "./diagrams/ascii";

export { PRESETS };

export type ExportFormat = "markdown" | "simplesaurus" | "html" | "pdf";

export interface ExportOptions {
  format: ExportFormat;
  style: CitationStyle;
  /** Pending suggestions: as before them, or applied. */
  suggestions: "original" | "accepted";
  /** In A4 layouts: an empty line at each page break (Markdown), or a page
   *  break (HTML, PDF). */
  pageBreaks: boolean;
  /** HTML and PDF: the look (see PRESETS). */
  preset: PresetId;
  /** PDF: the paper. "document" follows the document's page layout. */
  paper: Paper;
  /** Markdown: images from this computer written into the text (base64),
   *  so the file works on its own. HTML and PDF always have them. */
  embedImages: boolean;
  /** Markdown: diagrams drawn with . ' - | > instead of box-drawing
   *  characters, which some sites' code fonts lack (diagrams/ascii.ts). */
  plainDiagrams: boolean;
  /** Markdown: figures and references to them as Pandoc and Quarto write
   *  them (figures.ts pandocFigures), as `export --pandoc` does. */
  pandoc: boolean;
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
  /** Clean Markdown under these options. */
  markdown(o: ExportOptions): string;
  /** The file as Simplesaurus saves it. */
  file(): string;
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

const FORMATS: { id: ExportFormat; name: string; hint: string; ext: string; mime: string }[] = [
  { id: "markdown", name: "Markdown", hint: "For other tools: citations written out, no Simplesaurus data, notes left out.", ext: "md", mime: "text/markdown" },
  { id: "simplesaurus", name: "Simplesaurus Markdown", hint: "The file exactly as Simplesaurus saves it, with notes, suggestions and diagram sources.", ext: "md", mime: "text/markdown" },
  { id: "html", name: "HTML", hint: "A standalone web page.", ext: "html", mime: "text/html" },
  { id: "pdf", name: "PDF", hint: "Download it as a file, or print it.", ext: "pdf", mime: "application/pdf" },
];

// Markdown's own settings. Each format's own settings come first in the
// Settings panel, above the shared ones: lower down, people didn't scroll to find them.
const MARKDOWN_OPTIONS = `
  <div class="export-md">
    <label class="check export-pandoc"><input type="checkbox" class="export-pandoc-input"><span>Pandoc or Quarto figures<small>(each figure marked {#fig-id} and references written @fig-id, which Quarto numbers as "Figure N")</small></span></label>
    <label class="check export-plain"><input type="checkbox" class="export-plain-input"><span>Diagrams in plain characters<small>(. ' - | &gt; instead of lines and arrows, for Confluence and other sites whose code font doesn't line them up)</small></span></label>
    <div class="export-images" hidden>
      <p class="export-images-warning"></p>
      <label class="check"><input type="checkbox" class="export-embed-input"><span>Embed images in the text<small class="export-embed-size"></small></span></label>
    </div>
  </div>`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export function openExportDialog(src: ExportSource, defaults: { style: CitationStyle }) {
  let remembered: Partial<ExportOptions> = {};
  try {
    remembered = JSON.parse(localStorage.getItem("simplesaurus:export") ?? "{}");
  } catch {
    /* no stored choice */
  }
  // Pandoc or Quarto was a format of its own: a choice remembered from then is Markdown with the option on.
  if ((remembered.format as string) === "pandoc") remembered = { ...remembered, format: "markdown", pandoc: true };
  const o: ExportOptions = { format: "markdown", style: defaults.style, suggestions: "original", pageBreaks: src.paged, preset: "simplesaurus", embedImages: false, plainDiagrams: false, pandoc: false, ...remembered, paper: "document" };
  if (!FORMATS.some((f) => f.id === o.format)) o.format = "markdown";
  if (!PRESETS.some((p) => p.id === o.preset)) o.preset = "simplesaurus";
  if (!src.paged) o.pageBreaks = false;

  const dialog = fromHtml(`
    <div class="dialog export-dialog" role="dialog" aria-label="Export">
      <header class="dialog-head"><h2>Export</h2></header>
      <div class="export-body">
        <div class="export-options export-formats">
          <fieldset><legend>Format</legend>${FORMATS.map((f) => `<label class="export-format"><input type="radio" name="format" value="${f.id}"><span><b>${f.name}</b><small>${f.hint}</small></span></label>`).join("")}</fieldset>
        </div>
        <div class="export-options export-settings">
          <div class="export-heading">Settings</div>
          <p class="export-nothing" hidden>Nothing to set: the file is exported exactly as Simplesaurus saves it.</p>
          ${MARKDOWN_OPTIONS}
          <fieldset class="export-presets"><legend>Style</legend><div class="export-preset-list">${PRESETS.map((p) => `<button type="button" class="export-preset" data-preset="${p.id}" title="${esc(p.hint)}"><b>${p.name}</b><small>${esc(p.hint)}</small></button>`).join("")}</div></fieldset>
          <label class="field export-paper">Paper
            <select class="export-paper-select">
              <option value="document">As the document: ${esc(src.layout === "page" || src.layout === "full" ? "no pages, so A4 portrait" : paperFor("document", src.layout).name)}</option>
              ${PAPERS.map((p) => `<option value="${p.id}">${p.name}</option>`).join("")}
            </select>
          </label>
          <label class="field export-style">Citations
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
    pageBreaks: o.pageBreaks && !(o.format === "pdf" && o.paper !== "document" && o.paper !== src.layout),
    // A Markdown setting: HTML and PDF are made from Markdown too, and
    // Quarto's {#fig-id} and @fig-id would show in the page as written.
    pandoc: o.pandoc && o.format === "markdown",
  });
  // Images from this computer: read once, then written into HTML and PDF,
  // and into Markdown when asked.
  const first = src.markdown(effective());
  const linked = src.doc ? localImages(first) : [];
  // Diagrams (or trees) drawn with lines: the plain-characters option.
  const drawn = plainDiagrams(first) !== first;
  let images: Awaited<ReturnType<typeof readImages>> | null = null;
  // Maths, drawn by KaTeX with its fonts written into the page: loaded once,
  // for a document with maths (till then the preview shows its TeX).
  let maths: PrintMaths | null = null;
  // Saving and copying wait for them.
  let reading: Promise<void> = Promise.resolve();
  const output = (): string => {
    if (o.format === "simplesaurus") return src.file();
    const md = src.markdown(effective());
    if (o.format === "markdown") {
      const text = o.plainDiagrams ? plainDiagrams(md) : md;
      return images && o.embedImages ? embedImages(text, images.data) : text;
    }
    // PDF: the document lays out its own pages (print.ts); the preview is
    // the same document, so what is printed is what was shown.
    const page = buildDocument(md, { title: src.title, preset: o.preset, paper: o.format === "pdf" ? paperFor(o.paper, src.layout, o.preset) : null, authorDate: isAuthorDate(o.style), preview: o.format === "pdf", maths });
    // HTML and PDF have their images in them: there's nowhere else to find them.
    return images ? embedImagesInHtml(page, images.data) : page;
  };

  const refresh = () => {
    const f = FORMATS.find((x) => x.id === o.format)!;
    dialog.querySelectorAll<HTMLInputElement>("input[name=format]").forEach((r) => (r.checked = r.value === o.format));
    styleSel.value = o.style;
    sugSel.value = o.suggestions;
    breaks.checked = o.pageBreaks;
    // Options that don't apply to the format are hidden.
    $(".export-style").hidden = o.format === "simplesaurus";
    $(".export-suggestions").hidden = o.format === "simplesaurus";
    $(".export-breaks").hidden = o.format === "simplesaurus" || !src.paged;
    $(".export-nothing").hidden = o.format !== "simplesaurus";
    // Styles are for the formats that have a look: HTML and PDF.
    $(".export-presets").hidden = o.format !== "html" && o.format !== "pdf";
    $(".export-paper").hidden = o.format !== "pdf";
    paperSel.value = o.paper;
    // "As the document" follows the style when it has a page of its own.
    paperSel.options[0].textContent = o.preset === "book" ? "As the style: a 6 × 9 in book page" : asDocument;
    // Markdown with images from this computer: say they're only linked, and
    // what writing them into the text would add.
    const n = linked.length;
    $(".export-md").hidden = o.format !== "markdown";
    $<HTMLInputElement>(".export-pandoc-input").checked = o.pandoc;
    $(".export-images").hidden = !n;
    $(".export-images-warning").textContent = `This document has ${n === 1 ? "an image" : `${n} images`} from this computer. As links, ${n === 1 ? "it shows" : "they show"} only where the images folder goes with the file.`;
    $<HTMLInputElement>(".export-embed-input").checked = o.embedImages;
    $(".export-plain").hidden = !drawn;
    $<HTMLInputElement>(".export-plain-input").checked = o.plainDiagrams;
    $(".export-embed-size").textContent = !images
      ? "(working out the size…)"
      : `(adds about ${sizeText(embeddedSize(images.bytes, images.data.size))} of text${images.missing ? `; ${images.missing} couldn't be read and stay${images.missing === 1 ? "s" : ""} a link` : ""})`;
    dialog.querySelectorAll<HTMLElement>(".export-preset").forEach((b) => b.classList.toggle("chosen", b.dataset.preset === o.preset));
    const text = output();
    const rendered = o.format === "html" || o.format === "pdf";
    // Markdown is shown as the raw text that will be written; HTML and PDF
    // as the page.
    pre.hidden = rendered;
    frame.hidden = !rendered;
    // The PDF preview shows the page at the paper's width.
    if (rendered) frame.srcdoc = text;
    else pre.textContent = text;
    $(".export-preview-title").textContent = rendered ? `Preview: the ${f.name === "PDF" ? "page to print" : "web page"}` : "Preview: the file's text";
    size.textContent = `${text.length.toLocaleString()} characters`;
    copyBtn.hidden = o.format === "pdf";
    copyBtn.textContent = o.format === "html" ? "Copy HTML" : "Copy";
    // PDF: Download PDF (straight to a file) or Print… (the print dialog).
    go.textContent = o.format === "pdf" ? "Download PDF" : "Save as…";
    printBtn.hidden = o.format !== "pdf";
    try {
      localStorage.setItem("simplesaurus:export", JSON.stringify(o));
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
      refresh();
    }),
  );
  paperSel.addEventListener("change", () => ((o.paper = paperSel.value as Paper), refresh()));
  styleSel.addEventListener("change", () => ((o.style = styleSel.value as CitationStyle), refresh()));
  sugSel.addEventListener("change", () => ((o.suggestions = sugSel.value as ExportOptions["suggestions"]), refresh()));
  breaks.addEventListener("change", () => ((o.pageBreaks = breaks.checked), refresh()));
  $<HTMLInputElement>(".export-embed-input").addEventListener("change", (e) => ((o.embedImages = (e.target as HTMLInputElement).checked), refresh()));
  $<HTMLInputElement>(".export-plain-input").addEventListener("change", (e) => ((o.plainDiagrams = (e.target as HTMLInputElement).checked), refresh()));
  $<HTMLInputElement>(".export-pandoc-input").addEventListener("change", (e) => ((o.pandoc = (e.target as HTMLInputElement).checked), refresh()));

  copyBtn.addEventListener("click", async () => {
    await reading;
    await navigator.clipboard.writeText(output());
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
    const base = src.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "document";
    if (o.format === "pdf") {
      const paper = paperFor(o.paper, src.layout, o.preset);
      const built = buildDocument(src.markdown(effective()), { title: src.title, preset: o.preset, paper, authorDate: isAuthorDate(o.style), preview: false, maths });
      const html = images ? embedImagesInHtml(built, images.data) : built;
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
    try {
      const path = await invoke<string | null>("save_export", { name: `${base}.${f.ext}`, filter: f.name, extension: f.ext, contents: output() });
      if (!path) return;
      toast(`Exported to ${path}`);
      close();
    } catch (e) {
      note.textContent = String(e);
    }
  });

  $(".cancel").addEventListener("click", () => close());
  close = openOverlay(dialog);
  refresh();
  if (src.doc && linked.length) {
    reading = readImages(src.doc, linked).then((r) => {
      images = r;
      if (dialog.isConnected) refresh();
    });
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
