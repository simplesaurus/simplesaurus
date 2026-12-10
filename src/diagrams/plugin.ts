// Diagrams in the document.
//
// On disk a diagram is one code block in its kind's language: its drawing
// alone when that can be read back (a chart, a tree: chart-file.ts), or its
// drawing and, under a "── source ──" line, its source (source-line.ts).
// In the editor the second shows as its drawing; Edit changes the source
// and draws it again. Nothing is hidden.
//
// Files from before December 2026 kept a diagram as two things (written in
// the form above when opened: chart-file.ts `upgradeCharts`):
//   1. its art, in an ordinary ```text code block, where it was placed;
//   2. its source, in an HTML comment that is moved to the end of the file on
//      save, so the raw file reads cleanly from top to bottom:
//
//        <!-- simplesaurus:diagram flow 3f9a1c07
//        Request -> Cache hit?
//        -->
//
// The hex number is a hash of the art and is what links the two. Hand edits
// to the art keep the link (the hash is updated as you type) and are flagged;
// deleting the code block deletes its source.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { Mapping } from "@milkdown/kit/prose/transform";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { KINDS, render, type DiagramKind } from "./render";

import { captionKey, figureComment, figureId } from "../figures";
import { figureIdsOf, figuresOf, plainOf } from "../figure-plugin";
import { RENDERER, hash, makeComment, parseComment, type Source } from "./format";
import { chartTable, chartTableSource, drawnChartSource, hasTable, isPlainKind, plainOk, tableCells } from "./chart-file";
import { blockText, hasSourceLine, splitBlock } from "./source-line";
import { sourceOfArt } from "./read-art";
import { isRemote } from "../collab";
import { NARRATIVE } from "../review/model";
import { widget } from "../a11y/widgets";

/** A citation in the text (references.ts `REF`, named here so this file
 *  doesn't load the references to draw a diagram). */
const CITATION = "footnote_reference";

/** How a chart credits the link its data was imported from (credit.ts). */
export const CREDIT_LEAD = "Data from ";

/** "Data from Smith (2024)." for the source with the key `key`. */
export function creditNodes(schema: EditorState["schema"], key: string): PMNode[] {
  return [schema.text(CREDIT_LEAD), schema.nodes[CITATION]!.create({ label: key }, null, [schema.marks[NARRATIVE]!.create()]), schema.text(".")];
}

/** The source a caption credits its chart's data to, if it does. */
function creditOf(caption: PMNode): string | null {
  let key: string | null = null;
  caption.forEach((c) => {
    if (!key && c.type.name === CITATION) key = String(c.attrs.label);
  });
  return key;
}

/** A caption's own words: without the credit that follows them. */
export const captionWords = (caption: string) => caption.replace(new RegExp(`\\.?\\s*${CREDIT_LEAD.trim()}\\s*\\.?\\s*$`), "").replace(/\.$/, "");
export { hash, makeComment };

function commentOf(node: PMNode | null | undefined): Source | null {
  if (!node || node.type.name !== "paragraph" || node.childCount !== 1) return null;
  const child = node.firstChild!;
  return child.type.name === "html" ? parseComment(child.attrs.value) : null;
}

export interface Link {
  block: number;
  /** Its source is in view under its drawing, in the block. */
  sourced?: boolean;
  /** Its hidden source; -1 for a chart, which has none (chart-file.ts). */
  comment: number;
  /** A line chart's or heatmap's table of data, if it has one. */
  table?: number;
  kind: DiagramKind;
  source: string;
  handEdited: boolean;
}

/** What is worked out from one block alone, remembered with the block: an
 *  edit leaves every other block the same object (per-block.ts), so a key
 *  typed in a paragraph draws no diagram again and reads none back. */
function remembered<T>(work: (node: PMNode) => T): (node: PMNode) => T {
  const known = new WeakMap<PMNode, { value: T }>();
  return (node) => {
    let hit = known.get(node);
    if (!hit) known.set(node, (hit = { value: work(node) }));
    return hit.value;
  };
}

/** A code block's text and its fingerprint. */
const artOf = remembered((block) => {
  const text = block.textContent;
  return { text, hash: hash(text) };
});

/** A hidden source, and the drawing it makes now (when it was made by this
 *  renderer: art from an older one differs without having been edited). */
const sourceOf = remembered((node) => {
  const src = commentOf(node);
  return src && { src, drawing: src.renderer >= RENDERER ? render(src.kind, src.source) : null };
});

const linkCache = new WeakMap<PMNode, Link[]>();
export function findLinks(doc: PMNode): Link[] {
  const hit = linkCache.get(doc);
  if (hit) return hit;
  const comments: { pos: number; src: Source; drawing: string | null }[] = [];
  const blocks: { pos: number; text: string; hash: string; claimed: boolean }[] = [];
  doc.forEach((node, pos) => {
    const found = sourceOf(node);
    if (found) comments.push({ pos, ...found });
    else if (node.type.name === "code_block") blocks.push({ pos, ...artOf(node), claimed: false });
  });
  const links: Link[] = [];
  for (const { pos, src, drawing } of comments) {
    const b = blocks.find((b) => !b.claimed && b.hash === src.hash);
    if (!b) continue;
    b.claimed = true;
    links.push({
      block: b.pos,
      comment: pos,
      kind: src.kind,
      source: src.source,
      handEdited: drawing !== null && drawing !== b.text,
    });
  }
  links.push(...chartLinks(doc));
  links.sort((a, b) => a.block - b.block);
  linkCache.set(doc, links);
  return links;
}

/** A table node's cells, row by row. */
function cellsOf(table: PMNode): string[][] {
  const rows: string[][] = [];
  table.forEach((row) => {
    const cells: string[] = [];
    row.forEach((c) => cells.push(c.textContent));
    rows.push(cells);
  });
  return rows;
}

/** Charts (chart-file.ts): a ```bar block is its own source; a ```line
 *  or ```heatmap block's is its table, under it or (for a figure) in the
 *  appendix under "Data for Figure N". */
function chartLinks(doc: PMNode): Link[] {
  const tops: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => tops.push({ node, pos }));
  // (Asked for only by a chart with a table: most documents have none.)
  let figs: ReturnType<typeof figuresOf> | null = null;
  const out: Link[] = [];
  tops.forEach(({ node, pos }, i) => {
    const language = node.type.name === "code_block" ? String(node.attrs.language ?? "") : "";
    const sourced = KINDS.some((k) => k.kind === language) && hasSourceLine(node.textContent);
    if (sourced) {
      out.push({ block: pos, comment: -1, kind: language as DiagramKind, sourced: true, ...sourcedBlock(node) });
      return;
    }
    const kind = language;
    if (!isPlainKind(kind)) return;
    if (!hasTable(kind)) return void out.push({ block: pos, comment: -1, kind, ...ownSource(node) });
    figs ??= figuresOf(doc);
    const fig = figs.find((f) => f.imagePos === pos);
    // For a figure: the table after the paragraph "Data for Figure N" linking to it.
    const data = fig ? tops.findIndex((t) => t.node.type.name === "paragraph" && /^Data for Figure\s/.test(t.node.textContent) && refersTo(t.node, fig.id)) : -1;
    const after = data >= 0 ? data + 1 : i + (fig && tops[i + 1]?.pos === fig.captionPos ? 2 : 1);
    const table = tops[after]?.node.type.name === "table" ? tops[after] : null;
    const source = table ? tableSource(table.node)(kind) : "";
    // A diagram whose drawing no longer reads back was changed by hand.
    out.push({ block: pos, comment: -1, table: table?.pos, kind, source, handEdited: source ? drawingOf(kind, source) !== artOf(node).text : false });
  });
  return out;
}

/** A block that holds its source under its drawing (source-line.ts), and
 *  whether the drawing was changed by hand: the source no longer draws it. */
const sourcedBlock = remembered((block) => {
  const split = splitBlock(block.textContent);
  return { source: split.source, handEdited: render(String(block.attrs.language ?? "") as DiagramKind, split.source) !== split.art };
});

/** A chart that is its own source (a bar or progress chart's drawing, or
 *  any other read back from its art), and whether it was changed by hand:
 *  its drawing no longer reads back, or reads back as something else. */
const ownSource = remembered((block) => {
  const kind = String(block.attrs.language ?? "") as DiagramKind;
  const art = artOf(block).text;
  const source = (kind === "bar" || kind === "progress" ? drawnChartSource(kind, art) : sourceOfArt(kind, art)) ?? "";
  return { source, handEdited: source ? render(kind, source) !== art : true };
});

/** A table's source for a line chart or heatmap, by kind. */
const tableSource = remembered((table) => {
  const cells = cellsOf(table);
  const made = new Map<string, string>();
  return (kind: DiagramKind) => made.get(kind) ?? (made.set(kind, chartTableSource(kind as "line" | "heatmap", cells)), made.get(kind)!);
});

/** The drawing a chart's table makes (the last few, by kind and source). */
const drawings = new Map<string, string>();
function drawingOf(kind: DiagramKind, source: string): string {
  const key = `${kind}\n${source}`;
  let hit = drawings.get(key);
  if (hit === undefined) {
    if (drawings.size > 200) drawings.clear();
    drawings.set(key, (hit = render(kind, source)));
  }
  return hit;
}

/** Does a paragraph hold a reference to figure `id`? */
function refersTo(para: PMNode, id: string): boolean {
  let yes = false;
  para.forEach((c) => (yes ||= c.marks.some((m) => m.type.name === "figure_ref" && m.attrs.id === id)));
  return yes;
}

/** A table node for a line chart's or heatmap's source. */
function tableNode(schema: EditorState["schema"], kind: "line" | "heatmap", source: string): PMNode {
  const [head, ...rows] = tableCells(chartTable(kind, source));
  const n = schema.nodes;
  const cell = (type: typeof n.table_cell, text: string) => type.create(null, n.paragraph.create(null, text ? schema.text(text) : null));
  return n.table.create(null, [n.table_header_row.create(null, head.map((h) => cell(n.table_header, h))), ...rows.map((r) => n.table_row.create(null, r.map((c) => cell(n.table_cell, c))))]);
}

// --------------------------------------------------------------- commands

/** Insert a new diagram at the cursor; returns where its drawing is. */
export function insertDiagram(view: EditorView, kind: DiagramKind, source: string): number {
  const { state } = view;
  const { schema } = state;
  const art = render(kind, source);
  const chart = plainOk(kind, art);
  // Its drawing, and its source under it when the drawing can't be read back.
  const text = chart ? art : blockText(art, source);
  const block = schema.nodes.code_block.create({ language: kind }, text ? schema.text(text) : null);

  const $from = state.selection.$from;
  const top = $from.depth >= 1 ? $from.before(1) : 0;
  const topNode = $from.depth >= 1 ? $from.node(1) : null;
  let tr = state.tr;
  let at: number;
  if (topNode && topNode.type.name === "paragraph" && topNode.content.size === 0) {
    at = top;
    tr = tr.replaceWith(top, top + topNode.nodeSize, block);
  } else {
    at = topNode ? top + topNode.nodeSize : $from.pos;
    tr = tr.insert(at, block);
  }
  // A chart keeps no hidden source: a line chart's or heatmap's data is a table under it.
  if (hasTable(kind)) tr = tr.insert(at + block.nodeSize, tableNode(schema, kind, source));
  view.dispatch(tr.scrollIntoView());
  return at;
}

/** The figure a diagram's drawing belongs to (its caption), if any. */
export function diagramFigure(doc: PMNode, blockPos: number) {
  return figuresOf(doc).find((f) => f.imagePos === blockPos) ?? null;
}

/** Give a diagram a caption (making it a numbered figure), change it, or
 *  with an empty caption, remove it. The caption goes under the drawing;
 *  its details (figures.ts) at the end of the document. `credit`: the key
 *  of the source its data was imported from, said after the caption
 *  ("Data from …"); left out, a caption keeps the credit it has. */
export function setDiagramCaption(view: EditorView, blockPos: number, caption: string, credit?: string) {
  const { state } = view;
  const { schema } = state;
  const fig = diagramFigure(state.doc, blockPos);
  const text = caption.trim().replace(/\.$/, "");
  const key = credit ?? (fig ? creditOf(state.doc.nodeAt(fig.captionPos)!) : null);
  const para = schema.nodes.paragraph.create(null, [schema.text("Figure 0.", [schema.marks.emphasis.create()]), schema.text(` ${text}.${key ? " " : ""}`), ...(key ? creditNodes(schema, key) : [])]);
  const tr = state.tr;
  if (fig) {
    const cap = state.doc.nodeAt(fig.captionPos)!;
    const entry = state.doc.nodeAt(fig.commentPos)!;
    if (text) {
      // In place, so the tie is kept (the key follows: figure-plugin.ts).
      tr.replaceWith(fig.captionPos + 1, fig.captionPos + cap.nodeSize - 1, para.content);
    } else {
      const parts: [number, number][] = [[fig.captionPos, fig.captionPos + cap.nodeSize], [fig.commentPos, fig.commentPos + entry.nodeSize]];
      for (const [from, to] of parts.sort((a, b) => b[0] - a[0])) tr.delete(from, to);
    }
  } else if (text) {
    const block = state.doc.nodeAt(blockPos);
    if (!block) return;
    const id = figureId(text, figureIdsOf(state.doc));
    tr.insert(blockPos + block.nodeSize, para);
    const details = figureComment({ id, source: "", adapted: false, original: "", diagram: true }, captionKey(plainOf(para)));
    tr.insert(tr.doc.content.size, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: details })));
  } else return;
  view.dispatch(tr);
}

/** Re-render a linked diagram from new source. */
export function updateDiagram(view: EditorView, link: Link, kind: DiagramKind, source: string) {
  const { schema } = view.state;
  const art = render(kind, source);
  const block = view.state.doc.nodeAt(link.block)!;
  const chart = plainOk(kind, art);
  const text = chart ? art : blockText(art, source);
  let tr = view.state.tr.replaceWith(link.block + 1, link.block + block.nodeSize - 1, text ? schema.text(text) : []);
  // Only when it changes: a node's markup replaced counts as deleted where it starts (sync).
  const language = kind;
  if (block.attrs.language !== language) tr = tr.setNodeMarkup(link.block, null, { ...block.attrs, language });
  // Where the source is kept: a hidden block, a table, or the drawing itself.
  if (link.table !== undefined) {
    const tpos = tr.mapping.map(link.table);
    const tnode = tr.doc.nodeAt(tpos)!;
    if (hasTable(kind)) tr = tr.replaceWith(tpos, tpos + tnode.nodeSize, tableNode(schema, kind, source));
    else tr = tr.delete(tpos, tpos + tnode.nodeSize);
  } else if (hasTable(kind)) {
    const after = tr.mapping.map(link.block) + tr.doc.nodeAt(tr.mapping.map(link.block))!.nodeSize;
    const cap = diagramFigure(tr.doc, tr.mapping.map(link.block));
    const at = cap ? cap.captionPos + tr.doc.nodeAt(cap.captionPos)!.nodeSize : after;
    tr = tr.insert(at, tableNode(schema, kind, source));
  }
  // An older file's hidden source goes: the source is in the block now.
  if (link.comment >= 0) {
    const cpos = tr.mapping.map(link.comment);
    tr = tr.delete(cpos, cpos + tr.doc.nodeAt(cpos)!.nodeSize);
  }
  view.dispatch(tr);
}

/** Turn a diagram into a plain code block by dropping its source. */
export function detachDiagram(view: EditorView, link: Link) {
  // A chart: a plain code block (a line chart's table stays, as a table);
  // one with its source in view keeps only its drawing.
  if (link.comment < 0) {
    const b = view.state.doc.nodeAt(link.block)!;
    let tr = view.state.tr;
    if (link.sourced) {
      const art = splitBlock(b.textContent).art ?? "";
      tr = tr.replaceWith(link.block + 1, link.block + b.nodeSize - 1, art ? view.state.schema.text(art) : []);
    }
    view.dispatch(tr.setNodeMarkup(link.block, null, { ...b.attrs, language: "text" }));
    return;
  }
  const c = view.state.doc.nodeAt(link.comment)!;
  view.dispatch(view.state.tr.delete(link.comment, link.comment + c.nodeSize));
}

// ----------------------------------------------------------------- plugin

const KEY = new PluginKey<Link[]>("diagrams");

/** Keep sources in step with their art: refresh the hash after hand edits,
 *  delete the source when its code block is deleted. */
function sync(trs: readonly Transaction[], oldState: EditorState, newState: EditorState): Transaction | null {
  // Someone else's change in a shared document: their editor already did this.
  if (!trs.some((t) => t.docChanged) || trs.some(isRemote)) return null;
  const mapping = new Mapping();
  trs.forEach((t) => mapping.appendMapping(t.mapping));
  const tr = newState.tr;
  const deletions: [number, number][] = [];
  // Charts: deleting a line chart deletes its table; editing the table
  // draws the chart again from it.
  const before = findLinks(oldState.doc).filter((l) => l.comment < 0);
  for (const link of findLinks(newState.doc).filter((l) => l.comment < 0 && hasTable(l.kind) && l.source)) {
    const was = before.find((o) => o.table !== undefined && mapping.map(o.block) === link.block);
    if (!was || was.source === link.source) continue;
    const art = render(link.kind, link.source);
    const node = newState.doc.nodeAt(link.block)!;
    if (art && art !== node.textContent) tr.replaceWith(tr.mapping.map(link.block) + 1, tr.mapping.map(link.block) + node.nodeSize - 1, newState.schema.text(art));
  }
  for (const link of before) {
    if (link.table === undefined) continue;
    // Still there (its markup changed, "Make plain text", counts as deleted
    // where it starts: look for the block itself).
    const b = mapping.mapResult(link.block, -1);
    const t = mapping.mapResult(link.table, 1);
    const bnode = b.deletedAcross ? null : newState.doc.nodeAt(b.pos);
    const tnode = t.deleted ? null : newState.doc.nodeAt(t.pos);
    if (bnode?.type.name === "code_block" || tnode?.type.name !== "table") continue;
    deletions.push([t.pos, t.pos + tnode.nodeSize]);
    // Its "Data for Figure N" line, and the appendix heading if that empties it.
    const prev = newState.doc.resolve(t.pos).nodeBefore;
    if (prev?.type.name === "paragraph" && /^Data for Figure\s/.test(prev.textContent)) deletions.push([t.pos - prev.nodeSize, t.pos]);
  }
  for (const link of findLinks(oldState.doc)) {
    if (link.comment < 0) continue;
    const b = mapping.mapResult(link.block, 1);
    const c = mapping.mapResult(link.comment, 1);
    const cnode = newState.doc.nodeAt(c.pos);
    const src = c.deleted ? null : commentOf(cnode);
    if (!src || !cnode) continue;
    const bnode = b.deleted ? null : newState.doc.nodeAt(b.pos);
    if (!bnode || bnode.type.name !== "code_block") {
      deletions.push([c.pos, c.pos + cnode.nodeSize]);
      continue;
    }
    const h = hash(bnode.textContent);
    if (h !== src.hash) {
      const value = (cnode.firstChild!.attrs.value as string).replace(/^(<!--\s*simplesaurus:diagram\s+\w+\s+)[0-9a-f]+/, `$1${h}`);
      tr.setNodeMarkup(tr.mapping.map(c.pos) + 1, null, { value });
    }
  }
  for (const [from, to] of deletions.sort((a, b) => b[0] - a[0])) tr.delete(tr.mapping.map(from), tr.mapping.map(to));
  return tr.docChanged ? tr.setMeta("addToHistory", true) : null;
}

export type OpenEditor = (view: EditorView, link: Link | null, kind?: DiagramKind) => void;

export function diagrams(openEditor: OpenEditor) {
  return $prose(
    () =>
      new Plugin<Link[]>({
        key: KEY,
        state: {
          init: (_, state) => findLinks(state.doc),
          apply: (tr, prev, _old, state) => (tr.docChanged ? findLinks(state.doc) : prev),
        },
        appendTransaction: sync,
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            for (const link of KEY.getState(state) ?? []) {
              const block = state.doc.nodeAt(link.block)!;
              // With its source in view, it shows as its drawing (the
              // block, drawing and source, is in the file).
              decos.push(Decoration.node(link.block, link.block + block.nodeSize, { class: link.sourced ? "diagram-block diagram-sourced" : "diagram-block" }));
              const name = KINDS.find((k) => k.kind === link.kind)!.name;
              decos.push(
                widget("diagram-bar", link.block,
                  (view, getPos) => {
                    const bar = document.createElement("div");
                    bar.className = "diagram-bar";
                    bar.contentEditable = "false";
                    const label = document.createElement("span");
                    label.textContent = `◇ ${/chart/i.test(name) ? name : `${name} diagram`}${link.handEdited ? (link.sourced ? " · its drawing differs from its source" : " · edited by hand") : ""}`;
                    if (link.handEdited) label.title = link.sourced ? "Edit draws it again from its source." : "Editing it again will regenerate it from its source.";
                    const edit = document.createElement("button");
                    edit.textContent = "Edit";
                    const detach = document.createElement("button");
                    detach.textContent = "Make plain text";
                    detach.title = "Keep the drawing, forget its source";
                    // Look the link up again at click time; positions move.
                    const current = () => {
                      const pos = getPos();
                      return findLinks(view.state.doc).find((l) => l.block === pos) ?? null;
                    };
                    // On the press, for the mouse (the cursor stays where it is); on the click a keyboard or a screen reader sends.
                    const pressed = (b: HTMLButtonElement, run: () => void) => {
                      b.addEventListener("mousedown", (e) => (e.preventDefault(), run()));
                      b.addEventListener("click", (e) => e.detail === 0 && run());
                    };
                    pressed(edit, () => {
                      const l = current();
                      if (l) openEditor(view, l);
                    });
                    pressed(detach, () => {
                      const l = current();
                      if (l) detachDiagram(view, l);
                    });
                    // A drawing kept as itself that can't be read back has no source to edit.
                    if (link.comment < 0 && !link.source) label.textContent = `◇ ${name}${/chart/i.test(name) ? "" : " diagram"} · changed by hand, can't be edited as one`;
                    bar.append(...(link.comment < 0 && !link.source ? [label, detach] : [label, edit, detach]));
                    if (!link.sourced) return bar;
                    const box = document.createElement("div");
                    box.className = "diagram-sourced-view";
                    box.contentEditable = "false";
                    const pre = document.createElement("pre");
                    pre.className = "diagram-sourced-art";
                    pre.textContent = splitBlock(view.state.doc.nodeAt(link.block)?.textContent ?? "").art ?? "";
                    pre.title = "Double-click to edit";
                    pre.addEventListener("dblclick", () => {
                      const l = current();
                      if (l) openEditor(view, l);
                    });
                    box.append(bar, pre);
                    return box;
                  },
                  { side: -1, key: `diagram-${link.kind}-${hash(link.source)}-${link.handEdited}-${link.sourced ? hash(block.textContent) : ""}`, ignoreSelection: true },
                ),
              );
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
  );
}
