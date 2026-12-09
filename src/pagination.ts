// Page layout, chosen per document.
//
//   page          one long sheet of paper (the default; nothing is stored)
//   full          the window's width, no paper
//   a4            A4 portrait pages, one under another
//   a4-landscape  A4 landscape pages
//   a4-book       A4 pages side by side in facing pairs, like an open book
//
// The choice is stored in the document as a hidden tag at the end, written
// only when it isn't the default:  <!-- simplesaurus:layout a4-landscape -->
//
// Portrait and landscape pages are drawn, not built: the editor is one
// continuous editable element, so its blocks are measured and a page-break
// widget is placed before the block that would cross the bottom of a page.
// The widget fills the rest of the page (with its number), draws the gap
// between sheets and the next page's top margin. Breaks fall between
// blocks, and a heading moves to the next page with what it introduces.
//
// Book pages are portrait pages shown two at a time: the document is laid
// out as portrait pages, then every page is moved by a CSS transform into a
// grid of pairs (1 and 2 side by side, 3 and 4 below them, …) with a small
// gap between the two. Transforms don't change layout, so typing, selection
// and measuring are unaffected; a layer behind draws the sheets.
//
// In every paged layout, "Copy as Markdown" marks each page break with an
// intentionally empty line (see withPageBreaks).

import { $prose } from "@milkdown/kit/utils";
import { drawEverything } from "./culling";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { clearAllCodePages, editorOf, lineTops, setCodePages } from "./code-pages";
import { Fragment, type Node as PMNode } from "@milkdown/kit/prose/model";
import { pageZoom, setPageZoom } from "./page-zoom";
import { LAYOUTS, getDefaultLayout, layoutBlock, parseLayout, type Layout } from "./format/meta";
import { findMeta, replaceMeta } from "./meta-blocks";
import { widget } from "./a11y/widgets";
import { resizing, unlessResizing } from "./resizing";

export { LAYOUTS, type Layout };

// A4 at 96 dpi: 210 × 297 mm, with 25 mm margins.
const MM = 96 / 25.4;
export const A4_SHORT = Math.round(210 * MM); // 794
export const A4_LONG = Math.round(297 * MM); // 1123
export const MARGIN = Math.round(25 * MM); // 94
const GAP = 24;
/** Gap between the two pages of a pair in book layout. */
const BOOK_GAP = 24;


// --------------------------------------------------------- stored choice

/** The document's layout (the last tag wins) and where its tag is (null:
 *  the default). */
export function layoutOf(doc: PMNode): { layout: Layout; pos: number | null } {
  const found = findMeta(doc, "layout").at(-1);
  return { layout: parseLayout(found?.meta), pos: found?.pos ?? null };
}

/** Store a layout in the document: a tag at the end, or none for the default. */
export function setLayout(view: EditorView, layout: Layout) {
  view.dispatch(replaceMeta(view.state.tr, "layout", layoutBlock(layout)));
}

/** Show the open document in its layout (the root element's data attributes
 *  drive the stylesheet). */
function applyLayout(layout: Layout | null) {
  // Pages are placed by measuring every block: all drawn first (culling.ts).
  drawEverything();
  const root = document.documentElement.dataset;
  const l = layout ?? getDefaultLayout();
  root.layout = l;
  root.pageView = String(l !== "full");
  root.paged = String(l === "a4" || l === "a4-landscape");
  root.book = String(l === "a4-book");
  root.orientation = l === "a4-landscape" ? "landscape" : "portrait";
}

/** A screen too narrow for pages (a phone). */
const NARROW: Pick<MediaQueryList, "matches" | "addEventListener" | "removeEventListener"> =
  typeof matchMedia === "function" ? matchMedia("(max-width: 760px)") : { matches: false, addEventListener: () => {}, removeEventListener: () => {} };

/** Before a document has been read: its screen and loading placeholder
 *  are laid out as the default layout, which it most likely has (the
 *  window keeps the last document's layout otherwise). */
export const assumeDefaultLayout = () => applyLayout(NARROW.matches ? "full" : null);

const current = () => (document.documentElement.dataset.layout ?? "page") as Layout;
export const isPaged = () => ["a4", "a4-landscape", "a4-book"].includes(current());

/** The sheets of paper on screen, in page order, as rectangles in the
 *  window (scaled down with the pages when the window is narrow); null in
 *  a layout without pages. For the minimap. */
export function pageRects(view: EditorView): DOMRect[] | null {
  const mode = current();
  if (!isPaged()) return null;
  if (mode === "a4-book") {
    const sheets = view.dom.parentElement?.querySelectorAll<HTMLElement>(".book-sheet");
    return sheets?.length ? [...sheets].map((s) => s.getBoundingClientRect()) : null;
  }
  // Portrait and landscape: the editor is the column of pages, one under
  // another, a gap apart.
  const r = view.dom.getBoundingClientRect();
  const h = pageHeight() * pageZoom;
  const gap = GAP * pageZoom;
  const n = pageBreaks(view.state).length + 1;
  return Array.from({ length: n }, (_, i) => new DOMRect(r.left, r.top + i * (h + gap), r.width, h));
}
const pageHeight = () => (current() === "a4-landscape" ? A4_SHORT : A4_LONG);
const contentHeight = () => pageHeight() - 2 * MARGIN;

// ---------------------------------------------------------------- layout

export interface PageBreak {
  /** Document position (between top-level blocks) where a new page starts. */
  pos: number;
  /** Unused space left at the bottom of the page that ends here. */
  fill: number;
  /** Number of the page that ends here (1-based). */
  page: number;
  /** A break inside a code block (at `pos`): the line that starts the page. */
  line?: number;
}

interface State { breaks: PageBreak[]; pages: number }

export const pagesKey = new PluginKey<State>("pagination");

/** Called after every layout with the breaks (none outside the page
 *  layouts): the app records them for the simplesaurus command. */
let pagesListener: ((breaks: PageBreak[], view: EditorView) => void) | null = null;
export function onPagesMeasured(fn: typeof pagesListener) {
  pagesListener = fn;
}

export function pageBreaks(state: EditorState): PageBreak[] {
  return pagesKey.getState(state)?.breaks ?? [];
}

export interface Box {
  pos: number;
  top: number;
  bottom: number;
  /** Keep with the next block (a heading, or a lead-in ending in ":"). */
  keep?: boolean;
  /** A line of the code block at `pos`. */
  line?: number;
}

/** Lay out top-level blocks on pages of `height`. `boxes` are each block's
 *  top and bottom in pixels as rendered without page breaks. Spacing before
 *  a block at the top of a page is dropped (it would sit in the margin), and
 *  a heading never ends a page: it moves to the next page with the block it
 *  introduces, as word processors do. */
export function layout(boxes: Box[], height = A4_LONG - 2 * MARGIN): { breaks: PageBreak[]; lastUsed: number } {
  const breaks: PageBreak[] = [];
  let pageStart = 0;
  let i = 0;
  // The height of a run of blocks, from the top of the first (with its
  // margin) to the bottom of the last: positions as laid out, so margins
  // between blocks count once, as the browser collapses them (adding each
  // block's margins would overcount, and every page would end early).
  const usedBy = (start: number, end: number) => (end > start ? Math.max(...boxes.slice(start, end).map((b) => b.bottom)) - boxes[start].top : 0);
  // The lowest bottom on this page so far (usedBy, kept as it goes).
  let lowest = -Infinity;
  while (i < boxes.length) {
    const next = Math.max(lowest, boxes[i].bottom);
    // (A pixel's grace: measured positions carry sub-pixel rounding, more so
    // on pages scaled to fit the window, and a block that overflows by less
    // than a pixel shouldn't move to the next page on one screen only.)
    if (i > pageStart && next - boxes[pageStart].top > height + 1) {
      let at = i;
      while (at - 1 > pageStart && boxes[at - 1].keep) at--;
      breaks.push({ pos: boxes[at].pos, fill: Math.max(0, Math.round(height - usedBy(pageStart, at))), page: breaks.length + 1, ...(boxes[at].line !== undefined ? { line: boxes[at].line } : {}) });
      pageStart = at;
      i = at;
      lowest = -Infinity;
      continue;
    }
    lowest = next;
    i++;
  }
  return { breaks, lastUsed: usedBy(pageStart, boxes.length) };
}

// Measuring after an edit (the plugin's measure): only from the page
// before the edit, down to where the pages come back into step.

/** How many of the last measure's `old` breaks still stand after an edit
 *  from `editedFrom`: those up to the start of the page before the edited
 *  one (the edit may let that page take more). Measuring goes a block at a
 *  time, so only a page that starts between two top-level blocks (`between`)
 *  can be measured from. */
export function breaksToKeep(old: PageBreak[], editedFrom: number, between: (b: PageBreak) => boolean): number {
  let k = -1;
  old.forEach((b, i) => between(b) && b.pos < editedFrom && (k = i));
  let prev = k - 1;
  while (prev >= 0 && !between(old[prev])) prev--;
  return Math.max(0, prev + 1);
}

/** Where breaks measured again (`found`) come back into step with the last
 *  measure's (`old`): the first after the edit (past `editedTo`) that starts
 *  a page at the same block with the same space left. Every page after it
 *  is as it was, so its old breaks (`tail`) stand. Null: not yet. */
export function rejoin(found: PageBreak[], old: PageBreak[], editedTo: number): { found: PageBreak[]; tail: PageBreak[] } | null {
  for (let i = 0; i < found.length; i++) {
    const b = found[i];
    if (b.pos <= editedTo || b.line !== undefined) continue;
    const j = old.findIndex((o) => o.pos === b.pos && o.line === undefined && Math.abs(o.fill - b.fill) < 1);
    if (j >= 0) return { found: found.slice(0, i + 1), tail: old.slice(j + 1) };
  }
  return null;
}

function breakWidget(br: PageBreak) {
  return () => {
    const el = document.createElement("div");
    el.className = "page-break";
    el.contentEditable = "false";
    el.setAttribute("aria-label", `End of page ${br.page}`);
    // Rest of this page + its bottom margin, the gap, the next top margin.
    el.style.setProperty("--fill", `${br.fill + MARGIN}px`);
    el.style.setProperty("--top", `${MARGIN}px`);
    el.style.setProperty("--gap", `${GAP}px`);
    el.innerHTML = `<div class="page-end"><span class="page-number">${br.page}</span></div><div class="page-gap"></div><div class="page-start"></div>`;
    return el;
  };
}

/** Markdown export: each page break becomes an intentionally empty line
 *  (a paragraph holding only &nbsp;, which every viewer renders as a blank
 *  line, where plain blank lines would collapse). */
export function withPageBreaks(doc: PMNode, breaks: PageBreak[]): PMNode {
  if (!breaks.length) return doc;
  const schema = doc.type.schema;
  const blank = () => schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: "&nbsp;" }));
  const at = new Set(breaks.filter((b) => b.line === undefined).map((b) => b.pos));
  const out: PMNode[] = [];
  doc.forEach((node, pos) => {
    if (at.has(pos)) out.push(blank());
    out.push(node);
  });
  return doc.copy(Fragment.fromArray(out));
}

/** The layer that draws page gaps inside code blocks (whose scrolling box
 *  would clip anything drawn inside them). One per editor is enough: there
 *  is one editor at a time. */
const gapLayer = (() => {
  const el = document.createElement("div");
  el.className = "page-gap-layer";
  el.contentEditable = "false";
  el.setAttribute("aria-hidden", "true");
  return el;
})();

function clearLineBreaks(root: HTMLElement) {
  clearAllCodePages();
  for (const b of root.querySelectorAll<HTMLElement>(".split-block")) b.classList.remove("split-block");
  gapLayer.replaceChildren();
}

/** Breaks inside code blocks, given to each block's CodeMirror editor
 *  (code-pages.ts): the space above the line that starts a page, and in
 *  book layout the lines of later pages moved to their sheet. In the A4
 *  layouts the gap and page number are drawn in the layer. */
function applyLineBreaks(view: EditorView, breaks: PageBreak[], book: boolean) {
  const inner = breaks.filter((b) => b.line !== undefined);
  if (!inner.length) return;
  // The page each top-level block starts on.
  const blockPage = (pos: number) => 1 + breaks.filter((b) => b.pos < pos || (b.pos === pos && b.line === undefined)).length;
  for (const pos of new Set(inner.map((b) => b.pos))) {
    const dom = view.nodeDOM(pos);
    if (!(dom instanceof HTMLElement)) continue;
    const cm = editorOf(dom);
    if (!cm) continue;
    const mine = inner.filter((b) => b.pos === pos).sort((x, y) => x.line! - y.line!);
    const p0 = blockPage(pos);
    const start = bookOffset(p0);
    dom.classList.add("split-block");
    setCodePages(cm, {
      breaks: mine.map((b) => ({ line: b.line!, spacer: b.fill + MARGIN + GAP + MARGIN })),
      shifts: book
        ? mine.map((b, k) => {
            const o = bookOffset(p0 + k + 1);
            return { line: b.line!, dx: o.dx - start.dx, dy: o.dy - start.dy };
          })
        : [],
    });
    if (!book) {
      const pmTop = view.dom.getBoundingClientRect().top;
      // (On-screen distances are scaled with the pages: see page-zoom.ts.)
      const spacers = dom.querySelectorAll<HTMLElement>(".cm-page-spacer");
      mine.forEach((b, k) => {
        const sp = spacers[k];
        if (!sp) return;
        const gap = document.createElement("div");
        gap.className = "page-gap-bar";
        gap.style.top = `${(sp.getBoundingClientRect().top - pmTop) / pageZoom + b.fill + MARGIN}px`;
        gap.style.height = `${GAP}px`;
        const num = document.createElement("span");
        num.className = "page-number";
        num.textContent = String(b.page);
        gap.append(num);
        gapLayer.append(gap);
      });
    }
  }
}

/** A widget that sits above the block after it (not a page break, not a
 *  layer, not hidden metadata). */
function isLeadWidget(el: HTMLElement): boolean {
  const desc = (el as unknown as { pmViewDesc?: { node?: unknown } }).pmViewDesc;
  return !desc?.node && !el.matches(".page-break, .selection-ink, .page-gap-layer, .simplesaurus-meta, .prosemirror-virtual-cursor") && el.offsetHeight > 0 && getComputedStyle(el).position !== "absolute";
}

/** The parts of Crepe's code-block view used to keep its editor drawn. */
interface CodeBlockView {
  initializeCodeMirror?: () => void;
  scheduleTeardown?: () => void;
  simplesaurusKept?: boolean;
}

/** How long typing must stop before the pages are measured again (ms). */
const TYPING_PAUSE = 250;

/** Blocks that can break across pages between their children. */
const SPLITTABLE = new Set(["table", "bullet_list", "ordered_list"]);

/** An element's top relative to `root` as laid out, in exact (fractional)
 *  pixels: its on-screen position with the translations book layout applies
 *  (to it and its ancestors) taken back out. offsetTop would round to whole
 *  pixels, and the rounding adds up over a long document. */
let transformed = false;
function layoutTop(el: HTMLElement, root: HTMLElement): number {
  let shift = 0;
  // (Only book layout moves blocks by transforms.)
  if (transformed) for (let e: HTMLElement | null = el; e && e !== root; e = e.parentElement) {
    const t = getComputedStyle(e).transform;
    if (t && t !== "none") shift += new DOMMatrixReadOnly(t).m42;
  }
  return (el.getBoundingClientRect().top - root.getBoundingClientRect().top) / pageZoom - shift;
}
const heightOf = (el: HTMLElement) => el.getBoundingClientRect().height / pageZoom;

/** Code blocks wider than the text: their text made smaller until each
 *  fits (monospace, so width follows font size). On pages every block is
 *  fitted, since it can't be split sideways; otherwise only diagrams, as
 *  code is easier to read scrolled than shrunk. Crepe draws a block's editor
 *  only near the window, so `only` blocks are drawn everywhere first. */
function fitWideBlocks(view: EditorView, only?: (text: string) => boolean) {
  view.state.doc.forEach((node, pos) => {
    if (node.type.name !== "code_block" || (only && !only(node.textContent))) return;
    const nv = (view.nodeDOM(pos) as (HTMLElement & { pmViewDesc?: { spec?: CodeBlockView } }) | null)?.pmViewDesc?.spec;
    if (nv && typeof nv.initializeCodeMirror === "function" && !nv.simplesaurusKept) {
      nv.simplesaurusKept = true;
      nv.scheduleTeardown = () => {};
      nv.initializeCodeMirror();
    }
  });
  // Only blocks that changed (or all, when the width or the rule did), and
  // all the resets, then all the measuring, then all the sizes: measuring
  // between changes would make the browser lay the page out once per block.
  const width = view.dom.clientWidth;
  const rule = only ? "diagrams" : "all";
  const todo: { content: HTMLElement; sc: HTMLElement; fit: boolean }[] = [];
  view.state.doc.forEach((node, pos) => {
    if (node.type.name !== "code_block") return;
    const d = view.nodeDOM(pos);
    if (!(d instanceof HTMLElement)) return;
    // (The code editor's element is made again when it's redrawn: then it's new.)
    const was = fitted.get(d);
    if (was && was.node === node && was.width === width && was.rule === rule && was.content.isConnected && d.contains(was.content)) return;
    const content = d.querySelector<HTMLElement>(".cm-content");
    const sc = d.querySelector<HTMLElement>(".cm-scroller");
    if (!content || !sc) return;
    fitted.set(d, { node, width, rule, content });
    todo.push({ content, sc, fit: !only || only(node.textContent) });
  });
  for (const t of todo) t.content.style.fontSize = "";
  const sizes = todo.map((t) => {
    if (!t.fit) return "";
    const ratio = t.sc.clientWidth / t.sc.scrollWidth;
    return ratio < 0.999 ? `${Math.floor(parseFloat(getComputedStyle(t.content).fontSize) * ratio * 10) / 10}px` : "";
  });
  todo.forEach((t, i) => (t.content.style.fontSize = sizes[i]));
}
/** What each code block was last fitted for. */
const fitted = new WeakMap<HTMLElement, { node: PMNode; width: number; rule: string; content: HTMLElement }>();

/** A diagram's drawing: box-drawing characters. */
const isDiagram = (text: string) => /[┌┐└┘├┤┬┴┼│─╭╮╰╯▲▼◀▶]/.test(text);

/** Scale the pages down when the window is too narrow for them (the page,
 *  or two side by side in book layout, plus the notes column if shown). */
function fitPages(view: EditorView, mode: Layout) {
  const host = view.dom.parentElement as HTMLElement | null;
  const scroller = view.dom.closest<HTMLElement>(".editor-root");
  if (!host || !scroller) return;
  const paged = mode === "a4" || mode === "a4-landscape" || mode === "a4-book";
  let zoom = 1;
  if (paged) {
    const pages = mode === "a4-book" ? 2 * A4_SHORT + BOOK_GAP : mode === "a4-landscape" ? A4_LONG : A4_SHORT;
    const notes = mode !== "a4-book" && view.dom.closest(".milkdown")?.classList.contains("has-review") && !document.querySelector(".review-margin.drawer") ? 316 : 0;
    const natural = pages + notes + 32;
    // The outer width less room for a scrollbar: a scrollbar coming and
    // going as the pages shrink mustn't change the fit (it would loop).
    const room = scroller.offsetWidth - 20;
    if (room > 0 && room < natural) zoom = Math.max(0.3, room / natural);
  }
  zoom = Math.round(zoom * 1000) / 1000;
  setPageZoom(zoom);
  // Scaled as drawn, not laid out again (CSS zoom would re-wrap the text at
  // the smaller size, and the page breaks would move): a transform, made as
  // wide as it needs to be to fill the width once scaled, with the space it
  // no longer fills below it taken back.
  if (zoom === 1) {
    host.style.transform = host.style.transformOrigin = host.style.width = host.style.marginBottom = "";
    scroller.style.overflowX = "";
    return;
  }
  host.style.transformOrigin = "0 0";
  host.style.transform = `scale(${zoom})`;
  host.style.width = `${100 / zoom}%`;
  host.style.marginBottom = `${-(1 - zoom) * host.offsetHeight}px`;
  scroller.style.overflowX = "hidden";
}


/** The space a row break adds above a row, which measuring takes off. */
function rowShift(tr: HTMLElement): number {
  return tr.classList.contains("row-break") ? parseFloat(getComputedStyle(tr).getPropertyValue("--spacer")) || 0 : 0;
}

/** Book layout: where page `k` moves, as numbers. */
function bookOffset(k: number): { dx: number; dy: number } {
  const row = Math.floor((k - 1) / 2);
  return { dx: (k - 1) % 2 ? A4_SHORT + BOOK_GAP : 0, dy: -((k - 1) - row) * (A4_LONG + GAP) };
}

/** Where page `k` (1-based) of the vertical layout moves to in book layout:
 *  odd pages stay in the left column, even pages go beside the one before. */
function bookShift(k: number): string {
  const row = Math.floor((k - 1) / 2);
  const dx = (k - 1) % 2 ? A4_SHORT + BOOK_GAP : 0;
  const dy = -((k - 1) - row) * (A4_LONG + GAP);
  return `translate(${dx}px, ${dy}px)`;
}

const keepWithNext = (node: PMNode) =>
  node.type.name === "heading" || (node.type.name === "paragraph" && node.textContent.length < 160 && /:\s*$/.test(node.textContent));

// ---------------------------------------------------------------- plugin

export const pagination = $prose(
  () =>
    new Plugin<State>({
      key: pagesKey,
      state: {
        init: () => ({ breaks: [], pages: 1 }),
        apply: (tr, prev) => {
          const meta = tr.getMeta(pagesKey) as State | undefined;
          if (meta) return meta;
          if (!tr.docChanged || !prev.breaks.length) return prev;
          // Keep breaks in place while typing; they're re-measured shortly.
          return { ...prev, breaks: prev.breaks.map((b) => ({ ...b, pos: tr.mapping.map(b.pos) })) };
        },
      },
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          const s = pagesKey.getState(state);
          if (s?.breaks.length && isPaged()) {
            for (const b of s.breaks) {
              if (b.line !== undefined) continue; // inside a code block: done in the DOM
              const $b = state.doc.resolve(Math.min(b.pos, state.doc.content.size));
              const row = $b.depth > 0 && SPLITTABLE.has($b.parent.type.name) ? state.doc.nodeAt(b.pos) : null;
              if (row) {
                // A break between table rows: space above the row for the
                // rest of the page, the gap and the next top margin.
                const spacer = b.fill + MARGIN + GAP + MARGIN;
                decos.push(Decoration.node(b.pos, b.pos + row.nodeSize, {
                  class: "row-break",
                  style: `--fill: ${b.fill + MARGIN}px; --gap: ${GAP}px; --top: ${MARGIN}px; --spacer: ${spacer}px; --page-label: "${b.page}";`,
                }));
              } else decos.push(widget("page-break", b.pos, breakWidget(b), { side: -10, key: `pb-${b.page}-${Math.round(b.fill)}`, ignoreSelection: true }));
            }
          }
          // A layer for the page gaps inside code blocks (drawn by measure).
          if (isPaged()) decos.push(widget("page-gaps", 0, () => gapLayer, { side: -2, key: "page-gaps", ignoreSelection: true }));
          if (current() === "a4-book" && s) {
            // Each block moves to its page's place in the grid of pairs.
            let page = 1;
            let next = 0;
            state.doc.forEach((node, pos) => {
              while (next < s.breaks.length && (s.breaks[next].pos < pos || (s.breaks[next].pos === pos && s.breaks[next].line === undefined))) {
                page = s.breaks[next].page + 1;
                next++;
              }
              if (page > 1) decos.push(Decoration.node(pos, pos + node.nodeSize, { style: `transform: ${bookShift(page)}` }));
              // A code block's own line breaks: later blocks start on its last page.
              while (next < s.breaks.length && s.breaks[next].pos === pos && s.breaks[next].line !== undefined) {
                page = s.breaks[next].page + 1;
                next++;
              }
              // Rows of a table that continue on later pages move by the
              // difference between their page and the table's.
              if (SPLITTABLE.has(node.type.name)) {
                const start = bookOffset(page);
                let rpos = pos + 1;
                let rpage = page;
                let rnext = next;
                node.forEach((row) => {
                  while (rnext < s.breaks.length && s.breaks[rnext].pos <= rpos) {
                    rpage = s.breaks[rnext].page + 1;
                    rnext++;
                  }
                  if (rpage !== page) {
                    const o = bookOffset(rpage);
                    decos.push(Decoration.node(rpos, rpos + row.nodeSize, { style: `transform: translate(${o.dx - start.dx}px, ${o.dy - start.dy}px)` }));
                  }
                  rpos += row.nodeSize;
                });
                // Later blocks start from the table's last page.
                while (next < rnext) {
                  page = s.breaks[next].page + 1;
                  next++;
                }
              }
            });
          }
          return decos.length ? DecorationSet.create(state.doc, decos) : null;
        },
      },
      view(view: EditorView) {
        // The editor area hosts the sheets layer (style.css: .editor-host).
        view.dom.parentElement?.classList.add("editor-host");
        let frame = 0;
        let shown: Layout | null = null;

        const sync = () => {
          // On a phone-sized screen pages don't fit: the text flows to the
          // screen's width whatever the document's layout (which stays as
          // it is, for wider screens and for printing).
          const l = NARROW.matches ? "full" : layoutOf(view.state.doc).layout;
          if (l !== shown) {
            shown = l;
            applyLayout(l);
          }
        };

        // Book layout: the sheets behind the text, and the widgets (a
        // diagram's Edit bar, …) moved with their page. Widgets are not
        // document content, so ProseMirror leaves their styles alone.
        let sheets: HTMLElement | null = null;
        const drawBook = (pages: number) => {
          if (view.isDestroyed || current() !== "a4-book") return;
          const host = view.dom.parentElement!;
          if (!sheets) {
            sheets = document.createElement("div");
            sheets.className = "book-sheets";
            host.insertBefore(sheets, view.dom);
          }
          const rows = Math.ceil(pages / 2);
          // The vertical layout is pages tall; the grid only rows tall.
          view.dom.style.setProperty("--book-collapse", `${-(pages - rows) * (A4_LONG + GAP)}px`);
          sheets.style.left = `${view.dom.offsetLeft}px`;
          sheets.style.top = `${view.dom.offsetTop}px`;
          sheets.style.height = `${rows * (A4_LONG + GAP)}px`;
          if (sheets.childElementCount !== pages) {
            sheets.replaceChildren(
              ...Array.from({ length: pages }, (_, i) => {
                const sheet = document.createElement("div");
                sheet.className = "book-sheet";
                sheet.style.left = `${i % 2 ? A4_SHORT + BOOK_GAP : 0}px`;
                sheet.style.top = `${Math.floor(i / 2) * (A4_LONG + GAP)}px`;
                sheet.innerHTML = `<span class="page-number">${i + 1}</span>`;
                return sheet;
              }),
            );
          }
          const period = A4_LONG + GAP;
          for (const el of view.dom.children) {
            // Blocks are moved by decorations; this moves everything else.
            const desc = (el as unknown as { pmViewDesc?: { node?: unknown } }).pmViewDesc;
            if (!(el instanceof HTMLElement) || desc?.node) continue;
            const k = Math.floor(el.offsetTop / period) + 1;
            el.style.transform = k > 1 ? bookShift(k) : "";
          }
        };

        // Leaving book layout: put back everything book layout moved.
        const unshift = () => {
          for (const el of view.dom.children) if (el instanceof HTMLElement && el.style.transform) el.style.transform = "";
          view.dom.style.removeProperty("--book-collapse");
          sheets?.remove();
          sheets = null;
        };

        const publish = (breaks: PageBreak[]) => {
          const cur = pagesKey.getState(view.state)!;
          const same = breaks.length === cur.breaks.length && breaks.every((b, i) => b.pos === cur.breaks[i].pos && b.line === cur.breaks[i].line && Math.abs(b.fill - cur.breaks[i].fill) < 2);
          if (!same) view.dispatch(view.state.tr.setMeta(pagesKey, { breaks, pages: breaks.length + 1 }).setMeta("addToHistory", false));
        };

        // Since the last measure: the part of the document edits changed
        // (null: nothing, or measure it all).
        let dirty: { from: number; to: number } | null = null;
        let all = true;
        // The last page's used height, as last measured.
        let lastUsedBefore = 0;
        const measure = (whole = true) => {
          all ||= whole;
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            if (view.isDestroyed) return;
            const wholeDoc = all || !dirty;
            const edited = dirty;
            all = false;
            dirty = null;
            const mode = current();
            transformed = mode === "a4-book";
            fitPages(view, mode);
            if (mode !== "a4-book") unshift();
            if (!isPaged()) {
              // Leaving the page layouts: also the breaks given to code
              // blocks' editors, which no decoration of ours redraws.
              clearLineBreaks(view.dom);
              view.dom.style.removeProperty("--last-fill");
              // Diagrams wider than the text are scaled to fit here too.
              fitWideBlocks(view, isDiagram);
              publish([]);
              pagesListener?.([], view);
              return;
            }

            // Natural positions (offsetTop ignores transforms; the height of
            // every break widget above a block is taken off, so the layout
            // doesn't depend on itself), then lay the blocks out on pages.
            // Code blocks and diagrams break between lines (below). One wider
            // than the page can't be split sideways, so its text is made
            // smaller until it fits (monospace: width follows font size; CSS
            // zoom would also scale the transforms of book layout). Line
            // breaks from the last layout are cleared first, so the layout
            // doesn't depend on itself.
            clearLineBreaks(view.dom);
            fitWideBlocks(view);
            // Everything page breaks added above each top-level element
            // (break widgets, and the space above table rows and list items
            // that start a page), in one pass down the document.
            const above = new Map<Element, number>();
            const rowBreaksIn = new Map<Element, HTMLElement[]>();
            for (const r of view.dom.querySelectorAll<HTMLElement>(".row-break")) {
              let top: HTMLElement = r;
              while (top.parentElement && top.parentElement !== view.dom) top = top.parentElement;
              rowBreaksIn.set(top, [...(rowBreaksIn.get(top) ?? []), r]);
            }
            let added = 0;
            for (const child of view.dom.children) {
              above.set(child, added);
              if (!(child instanceof HTMLElement)) continue;
              if (child.classList.contains("page-break")) added += heightOf(child);
              else for (const r of rowBreaksIn.get(child) ?? []) added += rowShift(r);
            }
            // A row's: what's above its block, and the row breaks before it in the block.
            const addedAboveRow = (block: HTMLElement, row: HTMLElement) => {
              let h = above.get(block) ?? 0;
              for (const r of rowBreaksIn.get(block) ?? []) {
                if (r === row || r.contains(row) || !(r.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)) continue;
                h += rowShift(r);
              }
              return h;
            };
            // One top-level block's boxes.
            const boxesOf = (node: PMNode, pos: number, boxes: Box[]) => {
              const dom = view.nodeDOM(pos);
              if (!(dom instanceof HTMLElement) || dom.offsetParent === null) return; // hidden metadata
              const cs = getComputedStyle(dom);
              let top = layoutTop(dom, view.dom) - (above.get(dom) ?? 0);
              // Widgets just above a block (a diagram's "Edit" bar) go to the
              // same page as it: its box starts at the first of them.
              let lead = 0;
              for (let w = dom.previousElementSibling as HTMLElement | null; w && isLeadWidget(w); w = w.previousElementSibling as HTMLElement | null) {
                lead = layoutTop(dom, view.dom) - layoutTop(w, view.dom) + parseFloat(getComputedStyle(w).marginTop);
              }
              // The table's own row spacers aren't part of its height.
              const inner = (rowBreaksIn.get(dom) ?? []).reduce((h, r) => h + rowShift(r), 0);
              const box = { pos, top: top - (lead || parseFloat(cs.marginTop)), bottom: top + heightOf(dom) - inner + parseFloat(cs.marginBottom), keep: keepWithNext(node) };
              top = top + 0;
              // A table can break between its rows, as in a word processor;
              // its header row stays with the first row after it. (Without
              // this, a table taller than a page overflows it and every page
              // after it is out of place.)
              // So can a list, between its items.
              // And a code block or diagram, between its lines.
              const cm = node.type.name === "code_block" ? editorOf(dom) : null;
              const lines = cm ? lineTops(cm, dom) : [];
              if (lines.length > 1) {
                lines.forEach((ln, i) => {
                  boxes.push({ pos, line: i, top: i === 0 ? box.top : top + ln.top, bottom: i === lines.length - 1 ? box.bottom : top + ln.bottom });
                });
                return;
              }
              const splits = SPLITTABLE.has(node.type.name);
              const rows: HTMLElement[] = [];
              if (splits) node.forEach((_c, o) => {
                const d = view.nodeDOM(pos + 1 + o);
                if (d instanceof HTMLElement) rows.push(d);
              });
              if (splits && rows.length > 1 && rows.length === node.childCount) {
                let rpos = pos + 1;
                node.forEach((row, _o, i) => {
                  // The space a break adds sits inside the row (above its
                  // content), so the row's top already excludes it.
                  const y = layoutTop(rows[i], view.dom) - addedAboveRow(dom, rows[i]);
                  boxes.push({
                    pos: rpos,
                    top: i === 0 ? box.top : y,
                    bottom: i === rows.length - 1 ? box.bottom : y + heightOf(rows[i]) - rowShift(rows[i]),
                    keep: i === 0 && node.type.name === "table",
                  });
                  rpos += row.nodeSize;
                });
              } else boxes.push(box);
            };

            // After an edit, only from the page before the one it's on:
            // nothing above it moved, so the breaks above stay. And only
            // down to where a page starts at the same block as before:
            // every page after that is as it was, so its breaks stay too.
            const old = pagesKey.getState(view.state)!.breaks;
            let keep = 0;
            if (!wholeDoc && edited) {
              const size = view.state.doc.content.size;
              keep = breaksToKeep(old, edited.from, (b) => b.line === undefined && b.pos <= size && view.state.doc.resolve(b.pos).depth === 0);
            }
            const startAt = keep ? old[keep - 1].pos : 0;
            const blocks: [PMNode, number][] = [];
            view.state.doc.forEach((node, pos) => void (pos >= startAt && blocks.push([node, pos])));
            const boxes: Box[] = [];
            let found: PageBreak[] = [];
            let lastUsed = 0;
            let tail: PageBreak[] | null = null;
            const height = contentHeight();
            for (let i = 0; i < blocks.length; ) {
              // A few blocks at a time, checking after each lot whether the
              // pages have come back into step with the last measure.
              for (const end = Math.min(blocks.length, i + 24); i < end; i++) boxesOf(blocks[i][0], blocks[i][1], boxes);
              ({ breaks: found, lastUsed } = layout(boxes, height));
              if (wholeDoc || !edited || i >= blocks.length) continue;
              const joined = rejoin(found, old, edited.to);
              if (joined) {
                ({ found, tail } = joined);
                break;
              }
            }
            if (tail) lastUsed = lastUsedBefore;
            lastUsedBefore = lastUsed;
            const breaks = [...old.slice(0, keep), ...found, ...(tail ?? [])].map((b, i) => ({ ...b, page: i + 1 }));
            // For diagnosing layout problems from the browser's console.
            (view.dom as HTMLElement & { simplesaurusPages?: unknown }).simplesaurusPages = { boxes, breaks, from: startAt };
            const pages = breaks.length + 1;
            view.dom.style.setProperty("--last-fill", `${Math.max(0, height - lastUsed)}px`);
            view.dom.dataset.pages = String(pages);
            publish(breaks);
            // The page's height has settled: take back the space the scaled
            // pages no longer fill.
            if (pageZoom < 1 && view.dom.parentElement) view.dom.parentElement.style.marginBottom = `${-(1 - pageZoom) * view.dom.parentElement.offsetHeight}px`;
            pagesListener?.(breaks, view);
            applyLineBreaks(view, breaks, mode === "a4-book");
            if (mode === "a4-book") requestAnimationFrame(() => drawBook(pages));
          });
        };

        // Measuring adds the space at page breaks, which changes the page's
        // height, which the observer reports. Usually the second measure
        // agrees with the first and that's the end of it, but where a block
        // sits right at a page's edge the breaks can flip back and forth,
        // re-measuring every frame and freezing the window. So: a change of
        // width always re-measures; changes of height alone (our own breaks,
        // images and code editors loading) do too, up to a few in a row, and
        // then the layout settles until the next edit, resize or setting.
        let width = -1;
        let heightOnly: number[] = [];
        let settled = false;
        let pauseTimer = 0;
        const fresh = (whole = true) => {
          heightOnly = [];
          settled = false;
          clearTimeout(checkTimer);
          measure(whole);
        };
        // Heights that change by themselves (an image or a code editor
        // loading) are measured again over the whole document, once things
        // are quiet: an edit's own change of height is measured with the edit.
        let checkTimer = 0;
        const checkLater = () => {
          clearTimeout(checkTimer);
          checkTimer = window.setTimeout(() => measure(true), 600);
        };
        // A new width while a panel's edge is dragged: measured once it's let go (resizing.ts).
        const newWidth = () => {
          const w = Math.round(view.dom.getBoundingClientRect().width);
          if (w === width) return;
          width = w;
          fresh();
        };
        const ro = new ResizeObserver((entries) => {
          const w = Math.round(entries[entries.length - 1]?.contentRect.width ?? 0);
          if (w !== width) {
            if (resizing()) return unlessResizing(newWidth);
            width = w;
            return fresh();
          }
          if (settled) return;
          const now = performance.now();
          heightOnly = heightOnly.filter((t) => now - t < 2000);
          if (heightOnly.length >= 6) {
            settled = true;
            return;
          }
          heightOnly.push(now);
          checkLater();
        });
        ro.observe(view.dom);
        // A narrower or wider window changes how much the pages are scaled.
        const scroller = view.dom.closest<HTMLElement>(".editor-root");
        let outer = scroller?.offsetWidth ?? 0;
        const outerWidth = () => {
          if (!scroller || scroller.offsetWidth === outer) return;
          outer = scroller.offsetWidth;
          fresh();
        };
        const widthWatch = new ResizeObserver(() => {
          if (resizing()) return unlessResizing(outerWidth);
          if (!scroller || scroller.offsetWidth === outer) return;
          outer = scroller.offsetWidth;
          fresh();
        });
        if (scroller) widthWatch.observe(scroller);
        const onNarrow = () => {
          sync();
          fresh();
        };
        NARROW.addEventListener("change", onNarrow);
        // Text size and fonts change heights.
        const onSettings = () => fresh();
        window.addEventListener("simplesaurus:settings", onSettings);
        sync();
        measure();
        return {
          update: (v, prev) => {
            if (v.state.doc === prev.doc) return;
            // What changed, in this document's positions, added to what
            // changed since the last measure.
            const from = prev.doc.content.findDiffStart(v.state.doc.content);
            if (from !== null) {
              const end = prev.doc.content.findDiffEnd(v.state.doc.content);
              const to = Math.max(from, end?.b ?? from);
              const grew = v.state.doc.content.size - prev.doc.content.size;
              dirty = dirty
                ? { from: Math.min(dirty.from, from), to: Math.max(dirty.to >= from ? dirty.to + grew : dirty.to, to) }
                : { from, to };
            }
            sync();
            // After a pause in typing, not between keystrokes: what was typed
            // is drawn first, and the page breaks (moved along with the
            // text meanwhile) catch up when the typing stops.
            heightOnly = [];
            settled = false;
            clearTimeout(checkTimer);
            clearTimeout(pauseTimer);
            pauseTimer = window.setTimeout(() => measure(false), TYPING_PAUSE);
          },
          destroy: () => {
            unshift();
            // The layer outlives the editor (one for all): it mustn't keep the old page.
            clearLineBreaks(view.dom);
            gapLayer.remove();
            ro.disconnect();
            widthWatch.disconnect();
            setPageZoom(1);
            const host = view.dom.parentElement as HTMLElement | null;
            if (host) host.style.transform = host.style.transformOrigin = host.style.width = host.style.marginBottom = "";
            window.removeEventListener("simplesaurus:settings", onSettings);
            clearTimeout(checkTimer);
            clearTimeout(pauseTimer);
            NARROW.removeEventListener("change", onNarrow);
            cancelAnimationFrame(frame);
            applyLayout(null);
          },
        };
      },
    }),
);
