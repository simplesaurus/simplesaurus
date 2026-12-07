// Figures in the editor (format: figures.ts). Each figure's details are a
// hidden block (at the end of the document), tied to its caption paragraph
// by a hash of the caption's words; the tie is kept as the caption is
// typed (the hash is updated), and deleting the caption deletes the
// details. The image and its caption are styled as one figure; and as the
// document changes, figures are renumbered in order, with their captions
// ("Figure 2.") and every reference to them ("Figure 2", the figure_ref
// mark) kept in step. A reference to a figure that's gone reads "Figure ?".

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { EditorView } from "@milkdown/kit/prose/view";
import { Mapping } from "@milkdown/kit/prose/transform";
import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model";
import { ADD, FIGREF } from "./review/model";
import { captionKey, parseEntry, tieFigures, withKey, type Above, type FigureEntry } from "./figures";
import { isRemote } from "./collab";
import { markInternal } from "./meta-blocks";
import { partlyOpen } from "./open-in-pieces";
import { kindOfId } from "./numbered";

export interface FigureInDoc {
  id: string;
  number: number;
  source: string;
  adapted: boolean;
  original: string;
  diagram: boolean;
  /** Positions of its parts (top-level nodes): its details, caption, picture. */
  commentPos: number;
  captionPos: number;
  imagePos: number | null;
  /** The caption's text after "Figure N. ". */
  caption: string;
  /** Details in the old form (in the body, after the caption, no key). */
  old: boolean;
}

const LABEL = /^Figure (\d+|\?)\./;

// The figure's picture: an image, or a diagram's or chart's drawing.
function aboveOf(n: PMNode | null | undefined): Above {
  if (!n) return null;
  if (n.type.name === "code_block") return { code: true };
  if (n.type.name === "image-block") return { image: String(n.attrs.src ?? "") };
  if (n.type.name === "paragraph" && n.childCount === 1 && n.firstChild!.type.name === "image") return { image: String(n.firstChild!.attrs.src ?? "") };
  return null;
}

/** A paragraph's text as the file's reader sees it (figures.ts
 *  plainCaption): suggested insertions and references to figures left out,
 *  as are citations and other inline nodes. */
export function plainOf(para: PMNode): string {
  let out = "";
  para.forEach((c) => {
    if (c.isText && !c.marks.some((m) => m.type.name === ADD || m.type.name === FIGREF)) out += c.text;
  });
  return out;
}

/** The details a top-level node holds, if it is a figure's hidden line.
 *  Remembered per node: an edit leaves every other block the same object,
 *  so typing doesn't read every figure's details again. */
const entryCache = new WeakMap<PMNode, FigureEntry | null>();
export function entryOf(node: PMNode): FigureEntry | null {
  let e = entryCache.get(node);
  if (e === undefined) {
    // A comment on its own line is a paragraph holding one html node.
    const html = node.type.name === "html" ? node : node.type.name === "paragraph" && node.childCount === 1 && node.firstChild!.type.name === "html" ? node.firstChild! : null;
    e = html ? parseEntry(String(html.attrs.value)) : null;
    entryCache.set(node, e);
  }
  return e;
}

/** A caption paragraph's key, if the node is one ("Figure N." in italics). */
const captionCache = new WeakMap<PMNode, string | null>();
function captionOf(node: PMNode): string | null {
  let key = captionCache.get(node);
  if (key === undefined) {
    const first = node.type.name === "paragraph" ? node.firstChild : null;
    const ok = !!first?.isText && LABEL.test(first.text!) && first.marks.some((m) => m.type.name === "emphasis");
    key = ok ? captionKey(plainOf(node)) : null;
    captionCache.set(node, key);
  }
  return key;
}

interface Scan {
  figures: FigureInDoc[];
  /** Captions tied to no details: where and their key. */
  loose: { pos: number; key: string }[];
}
const docCache = new WeakMap<PMNode, Scan>();

/** The figures, in order: each caption with the details tied to it. */
export const figuresOf = (doc: PMNode): FigureInDoc[] => scan(doc).figures;

function scan(doc: PMNode): Scan {
  const hit = docCache.get(doc);
  if (hit) return hit;
  const caps: { pos: number; node: PMNode; key: string; above: Above; imagePos: number | null }[] = [];
  const entries: { pos: number; e: FigureEntry }[] = [];
  const old: (number | null)[] = [];
  let prev: { node: PMNode; pos: number } | null = null;
  doc.forEach((node, pos) => {
    const e = entryOf(node);
    if (e) {
      entries.push({ pos, e });
      old.push(e.key === null && caps.length ? caps.length - 1 : null);
    } else {
      const key = captionOf(node);
      if (key !== null) {
        const above = aboveOf(prev?.node);
        caps.push({ pos, node, key, above, imagePos: above ? prev!.pos : null });
      }
    }
    prev = { node, pos };
  });
  const tie = tieFigures(
    entries.map((x) => x.e),
    caps,
    old,
  );
  const out = entries
    .map((x, i) => ({ x, c: tie[i] }))
    .filter((t): t is { x: (typeof entries)[number]; c: number } => t.c !== null)
    .sort((a, b) => a.c - b.c)
    .map(({ x, c }, n) => ({
      id: x.e.id,
      number: n + 1,
      source: x.e.source,
      adapted: x.e.adapted,
      original: x.e.original,
      diagram: !!x.e.diagram,
      commentPos: x.pos,
      captionPos: caps[c].pos,
      imagePos: caps[c].imagePos,
      caption: caps[c].node.textContent.replace(/^Figure (\d+|\?)\.\s*/, ""),
      old: x.e.key === null,
    }));
  const tied = new Set(tie);
  const found = { figures: out, loose: caps.filter((_, j) => !tied.has(j)).map((c) => ({ pos: c.pos, key: c.key })) };
  docCache.set(doc, found);
  return found;
}

/** Every figure id in the document, tied to a caption or not. */
export function figureIdsOf(doc: PMNode): string[] {
  const ids: string[] = [];
  doc.forEach((n) => {
    const e = entryOf(n);
    if (e) ids.push(e.id);
  });
  return ids;
}

/** Details whose caption was deleted lately, by the caption's key: a cut
 *  caption pasted back (or dragged: a delete and an insert) gets them again. */
const deleted = new Map<string, string>();
function remember(key: string, line: string) {
  deleted.delete(key);
  deleted.set(key, line);
  if (deleted.size > 50) deleted.delete(deleted.keys().next().value!);
}

const htmlOf = (n: PMNode) => (n.type.name === "html" ? n : n.firstChild!);

/** Keep details tied to their captions: refresh the key after an edit to
 *  the caption, delete the details when the caption is deleted (and give
 *  them back if it comes back). */
function sync(trs: readonly Transaction[], oldState: EditorState, newState: EditorState): Transaction {
  const mapping = new Mapping();
  trs.forEach((t) => mapping.appendMapping(t.mapping));
  const tr = newState.tr;
  const deletions: [number, number][] = [];
  const now = scan(newState.doc);
  const stillTied = new Set(now.figures.map((f) => f.id));
  for (const f of figuresOf(oldState.doc)) {
    if (f.old) continue;
    const c = mapping.mapResult(f.commentPos, 1);
    const cnode = c.deleted ? null : newState.doc.nodeAt(c.pos);
    if (!cnode || entryOf(cnode)?.id !== f.id) continue;
    const p = mapping.mapResult(f.captionPos, 1);
    const pnode = p.deleted ? null : newState.doc.nodeAt(p.pos);
    if (!pnode || pnode.type.name !== "paragraph") {
      // Moved (found by its key elsewhere), or gone with its figure.
      if (stillTied.has(f.id)) continue;
      remember(entryOf(cnode)!.key!, String(htmlOf(cnode).attrs.value));
      deletions.push([c.pos, c.pos + cnode.nodeSize]);
      continue;
    }
    const key = captionKey(plainOf(pnode));
    if (key !== entryOf(cnode)!.key) tr.setNodeMarkup(cnode.type.name === "html" ? c.pos : c.pos + 1, null, { value: withKey(String(htmlOf(cnode).attrs.value), key) });
  }
  for (const [from, to] of deletions.sort((a, b) => b[0] - a[0])) tr.delete(tr.mapping.map(from), tr.mapping.map(to));
  // A deleted caption back (pasted, undone elsewhere): its details too.
  const ids = new Set(now.loose.length && deleted.size ? figureIdsOf(tr.doc) : []);
  for (const cap of deleted.size ? now.loose : []) {
    const line = deleted.get(cap.key);
    const e = line ? parseEntry(line) : null;
    if (!line || !e || ids.has(e.id)) continue;
    deleted.delete(cap.key);
    ids.add(e.id);
    const { schema } = newState;
    tr.insert(tr.doc.content.size, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: line })));
  }
  return tr;
}

/** Rewrite numbers that are out of step, in `tr` (on its document). */
function renumber(tr: Transaction): Transaction {
  const doc = tr.doc;
  const figs = figuresOf(doc);
  const num = new Map(figs.map((f) => [f.id, f.number]));
  const edits: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
  for (const f of figs) {
    const para = doc.nodeAt(f.captionPos)!;
    const first = para.firstChild;
    const m = first?.isText ? /^Figure (\d+|\?)/.exec(first.text!) : null;
    if (m && m[1] !== String(f.number)) edits.push({ from: f.captionPos + 1 + 7, to: f.captionPos + 1 + m[0].length, text: String(f.number), marks: first!.marks });
  }
  doc.descendants((node, pos) => {
    const ref = node.isText ? node.marks.find((m) => m.type.name === FIGREF) : null;
    // (A table's, equation's or theorem's is numbered-plugin.ts's.)
    if (!ref || kindOfId(String(ref.attrs.id))) return;
    const want = `Figure ${num.get(ref.attrs.id) ?? "?"}`;
    if (node.text !== want) edits.push({ from: pos, to: pos + node.nodeSize, text: want, marks: node.marks });
  });
  for (const e of edits.sort((a, b) => b.from - a.from)) tr.replaceWith(e.from, e.to, doc.type.schema.text(e.text, e.marks));
  return tr;
}

/** After a change of ours: details kept tied, then numbers in step. Only
 *  the numbers: left out of the undo history. */
function afterChange(trs: readonly Transaction[], oldState: EditorState, state: EditorState): Transaction | null {
  // Not while the document is still arriving in pieces (open-in-pieces.ts).
  if (partlyOpen()) return null;
  const tr = sync(trs, oldState, state);
  const tied = tr.docChanged;
  renumber(tr);
  if (!tr.docChanged) return null;
  // The app's own change: never a suggestion in Suggesting mode.
  markInternal(tr);
  return tied ? tr : tr.setMeta("addToHistory", false);
}

const key = new PluginKey("figures");
const decoCache = new WeakMap<PMNode, DecorationSet | null>();

/** Numbers in a freshly opened document. Run when the editor is made, and
 *  again once a long document is all in (app.ts): until then it does
 *  nothing, as a reference to a figure that hasn't arrived would lose its
 *  number. */
export function figuresOpened(view: EditorView) {
  if (view.isDestroyed || partlyOpen()) return;
  const tr = renumber(view.state.tr);
  if (tr.docChanged) view.dispatch(tr.setMeta("addToHistory", false));
}

export const figurePlugin = $prose(
  () =>
    new Plugin({
      key,
      // Someone else's change in a shared document: their editor already did this.
      appendTransaction: (trs, old, state) => (trs.some((t) => t.docChanged) && !trs.some(isRemote) ? afterChange(trs, old, state) : null),
      view: (view) => {
        queueMicrotask(() => figuresOpened(view));
        return {};
      },
      props: {
        decorations(state) {
          const hit = decoCache.get(state.doc);
          if (hit !== undefined) return hit;
          const decos: Decoration[] = [];
          // Every figure's details are hidden, tied or not.
          state.doc.forEach((n, pos) => {
            if (entryOf(n)) decos.push(Decoration.node(pos, pos + n.nodeSize, { class: "simplesaurus-meta" }));
          });
          for (const f of figuresOf(state.doc)) {
            const node = (p: number | null, cls: string) => {
              if (p !== null) decos.push(Decoration.node(p, p + state.doc.nodeAt(p)!.nodeSize, { class: cls, "data-figure": f.id }));
            };
            node(f.imagePos, "figure-image");
            node(f.captionPos, "figure-caption");
          }
          const set = decos.length ? DecorationSet.create(state.doc, decos) : null;
          decoCache.set(state.doc, set);
          return set;
        },
      },
    }),
);
