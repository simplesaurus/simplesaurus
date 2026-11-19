// The Export window: choose a format and options, see exactly what will be
// exported, then copy it, save it as a file, or print it (to PDF).
//
//   Markdown            clean Markdown for other tools: in-text citations
//                       written out, no Simplesaurus data, notes left out
//   Simplesaurus Markdown  the file exactly as Simplesaurus saves it
//   HTML                a standalone web page
//   PDF                 the web page, printed (the print dialog saves PDFs)

import { invoke } from "@tauri-apps/api/core";
import { save } from "@tauri-apps/plugin-dialog";
import { STYLES, isAuthorDate, type CitationStyle } from "./citestyle";
import { PRESETS, buildDocument, type PaperSpec, type PresetId } from "./print";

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
}

export type Paper = "document" | "a4" | "a4-landscape" | "a4-book" | "letter";
/** A document's page layouts as paper ("page" and "full" have none). */
type DocLayout = "page" | "full" | "a4" | "a4-landscape" | "a4-book";

const PAPERS: (PaperSpec & { id: Exclude<Paper, "document"> })[] = [
  { id: "a4", name: "A4 portrait", width: 210, height: 297 },
  { id: "a4-landscape", name: "A4 landscape", width: 297, height: 210 },
  // Facing pages, as a book is printed: the inner and outer margins swap.
  { id: "a4-book", name: "A4 book (facing pages)", width: 210, height: 297, mirrored: true },
  { id: "letter", name: "US Letter", width: 215.9, height: 279.4 },
];

/** The paper for an export: the chosen one, or the document's layout
 *  (A4 portrait for a document without pages). */
function paperFor(paper: Paper, layout: DocLayout): PaperSpec {
  const id = paper === "document" ? (layout === "page" || layout === "full" ? "a4" : layout) : paper;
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
}

const FORMATS: { id: ExportFormat; name: string; hint: string; ext: string; mime: string }[] = [
  { id: "markdown", name: "Markdown", hint: "For other tools: citations written out, no Simplesaurus data, notes left out.", ext: "md", mime: "text/markdown" },
  { id: "simplesaurus", name: "Simplesaurus Markdown", hint: "The file exactly as Simplesaurus saves it, with notes, suggestions and diagram sources.", ext: "md", mime: "text/markdown" },
  { id: "html", name: "HTML", hint: "A standalone web page.", ext: "html", mime: "text/html" },
  { id: "pdf", name: "PDF", hint: "Download it as a file, or print it.", ext: "pdf", mime: "application/pdf" },
];

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
const toast = (text: string) => window.dispatchEvent(new CustomEvent("simplesaurus:toast", { detail: text }));

export function openExportDialog(src: ExportSource, defaults: { style: CitationStyle }) {
  let remembered: Partial<ExportOptions> = {};
  try {
    remembered = JSON.parse(localStorage.getItem("simplesaurus:export") ?? "{}");
  } catch {
    /* no stored choice */
  }
  const o: ExportOptions = { format: "markdown", style: defaults.style, suggestions: "original", pageBreaks: src.paged, preset: "simplesaurus", ...remembered, paper: "document" };
  if (!PRESETS.some((p) => p.id === o.preset)) o.preset = "simplesaurus";
  if (!src.paged) o.pageBreaks = false;

  const overlay = document.createElement("div");
  overlay.className = "dialog-overlay";
  overlay.innerHTML = `
    <div class="dialog export-dialog" role="dialog" aria-label="Export">
      <header class="dialog-head"><h2>Export</h2></header>
      <div class="export-body">
        <div class="export-options">
          <fieldset><legend>Format</legend>${FORMATS.map((f) => `<label class="export-format"><input type="radio" name="format" value="${f.id}"><span><b>${f.name}</b><small>${f.hint}</small></span></label>`).join("")}</fieldset>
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
          <iframe class="export-frame" title="Preview" sandbox="allow-same-origin allow-scripts allow-modals"></iframe>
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
    </div>`;
  const $ = <T extends HTMLElement>(sel: string) => overlay.querySelector<T>(sel)!;
  const pre = $(".export-preview");
  const frame = $<HTMLIFrameElement>(".export-frame");
  const size = $(".export-size");
  const styleSel = $<HTMLSelectElement>(".export-style-select");
  const paperSel = $<HTMLSelectElement>(".export-paper-select");
  const sugSel = $<HTMLSelectElement>(".export-suggestions-select");
  const breaks = $<HTMLInputElement>(".export-breaks-input");
  const copyBtn = $<HTMLButtonElement>(".copy");
  const go = $<HTMLButtonElement>(".go");
  const printBtn = $<HTMLButtonElement>(".print");
  const note = $(".dialog-note");

  /** The export's text: Markdown, or the HTML page (for HTML and PDF). */
  /** The options as the Markdown is built: the editor's page breaks only
   *  fit the document's own paper, so a different paper drops them. */
  const effective = (): ExportOptions =>
    o.format === "pdf" && o.paper !== "document" && o.paper !== src.layout ? { ...o, pageBreaks: false } : o;
  const output = (): string => {
    if (o.format === "simplesaurus") return src.file();
    const md = src.markdown(effective());
    if (o.format === "markdown") return md;
    // PDF: the document lays out its own pages (print.ts); the preview is
    // the same document, so what is printed is what was shown.
    return buildDocument(md, { title: src.title, preset: o.preset, paper: o.format === "pdf" ? paperFor(o.paper, src.layout) : null, authorDate: isAuthorDate(o.style), preview: o.format === "pdf" });
  };

  const refresh = () => {
    const f = FORMATS.find((x) => x.id === o.format)!;
    // The PDF preview's sheet at real size can be wider than the pane:
  // scale the whole page down to fit (only the preview; printing is 1:1).
  frame.addEventListener("load", () => {
    const d = frame.contentDocument;
    if (!d || o.format !== "pdf") return;
    d.documentElement.style.zoom = "1";
    const sheet = (d.querySelector<HTMLElement>(".page")?.offsetWidth ?? d.body.offsetWidth) + 32;
    d.documentElement.style.zoom = String(Math.min(1, frame.clientWidth / sheet));
  });
  overlay.querySelectorAll<HTMLInputElement>("input[name=format]").forEach((r) => (r.checked = r.value === o.format));
    styleSel.value = o.style;
    sugSel.value = o.suggestions;
    breaks.checked = o.pageBreaks;
    // Options that don't apply to the format are hidden.
    $(".export-style").hidden = o.format === "simplesaurus";
    $(".export-suggestions").hidden = o.format === "simplesaurus";
    $(".export-breaks").hidden = o.format === "simplesaurus" || !src.paged;
    // Styles are for the formats that have a look: HTML and PDF.
    $(".export-presets").hidden = o.format !== "html" && o.format !== "pdf";
    $(".export-paper").hidden = o.format !== "pdf";
    paperSel.value = o.paper;
    overlay.querySelectorAll<HTMLElement>(".export-preset").forEach((b) => b.classList.toggle("chosen", b.dataset.preset === o.preset));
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

  overlay.querySelectorAll<HTMLInputElement>("input[name=format]").forEach((r) =>
    r.addEventListener("change", () => {
      o.format = r.value as ExportFormat;
      refresh();
    }),
  );
  overlay.querySelectorAll<HTMLElement>(".export-preset").forEach((b) =>
    b.addEventListener("click", () => {
      o.preset = b.dataset.preset as PresetId;
      refresh();
    }),
  );
  paperSel.addEventListener("change", () => ((o.paper = paperSel.value as Paper), refresh()));
  styleSel.addEventListener("change", () => ((o.style = styleSel.value as CitationStyle), refresh()));
  sugSel.addEventListener("change", () => ((o.suggestions = sugSel.value as ExportOptions["suggestions"]), refresh()));
  breaks.addEventListener("change", () => ((o.pageBreaks = breaks.checked), refresh()));

  copyBtn.addEventListener("click", async () => {
    await navigator.clipboard.writeText(output());
    toast(o.format === "html" ? "HTML copied" : "Markdown copied");
  });
  // The preview is the page: printing it prints what was shown.
  const print = () => {
    frame.contentWindow?.focus();
    frame.contentWindow?.print();
  };
  printBtn.addEventListener("click", print);
  go.addEventListener("click", async () => {
    const f = FORMATS.find((x) => x.id === o.format)!;
    const base = src.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "document";
    if (o.format === "pdf") {
      const path = await save({ defaultPath: `${base}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] }).catch(() => null);
      if (!path) return;
      const paper = paperFor(o.paper, src.layout);
      const html = buildDocument(src.markdown(effective()), { title: src.title, preset: o.preset, paper, authorDate: isAuthorDate(o.style), preview: false });
      go.disabled = true;
      go.textContent = "Making the PDF…";
      try {
        await invoke("export_pdf", { html, path, widthMm: paper.width, heightMm: paper.height });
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
    const path = await save({ defaultPath: `${base}.${f.ext}`, filters: [{ name: f.name, extensions: [f.ext] }] }).catch(() => null);
    if (!path) return;
    try {
      await invoke("write_export", { path, contents: output() });
      toast(`Exported to ${path}`);
      close();
    } catch (e) {
      note.textContent = String(e);
    }
  });

  const close = () => overlay.remove();
  $(".cancel").addEventListener("click", close);
  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  overlay.addEventListener("keydown", (e) => e.key === "Escape" && close());
  document.body.append(overlay);
  refresh();
  (overlay.querySelector<HTMLInputElement>("input[name=format]:checked") ?? go).focus();
}
