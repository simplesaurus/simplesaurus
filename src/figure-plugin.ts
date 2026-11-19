// Figures in the editor (format: figures.ts). The hidden comment is hidden;
// the image and its caption are styled as one figure; and as the document
// changes, figures are renumbered in order, with their captions ("Figure
// 2.") and every reference to them ("Figure 2", the figure_ref mark) kept
// in step. A reference to a figure that's gone reads "Figure ?".

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { FIGREF } from "./review/model";
import { figuresIn } from "./figures";
import { isRemote } from "./collab";

export interface FigureInDoc {
  id: string;
  number: number;
  source: string;
  adapted: boolean;
  original: string;
  /** Positions of its parts (top-level nodes). */
  commentPos: number;
  captionPos: number | null;
  imagePos: number | null;
  /** The caption's text after "Figure N. ". */
  caption: string;
}

// The figure's picture: an image, or a diagram's or chart's drawing.
const isImage = (n: PMNode | null | undefined) =>
  !!n && (n.type.name === "image-block" || n.type.name === "code_block" || (n.type.name === "paragraph" && n.childCount === 1 && n.firstChild!.type.name === "image"));
const CAPTION = /^Figure (\d+|\?)\.\s*/;

/** The figure a top-level node's hidden comment describes, if it is one.
 *  Remembered per node: an edit leaves every other block the same object,
 *  so typing doesn't read every figure's comment again. */
const metaOf = new WeakMap<PMNode, ReturnType<typeof figuresIn>[number] | null>();
function figureMeta(node: PMNode) {
  let meta = metaOf.get(node);
  if (meta === undefined) {
    // A comment on its own line is a paragraph holding one html node.
    const html = node.type.name === "html" ? node : node.type.name === "paragraph" && node.childCount === 1 && node.firstChild!.type.name === "html" ? node.firstChild! : null;
    meta = html ? (figuresIn(String(html.attrs.value).trim())[0] ?? null) : null;
    metaOf.set(node, meta);
  }
  return meta;
}

/** The figures, in order, found by their hidden comments. */
export function figuresOf(doc: PMNode): FigureInDoc[] {
  const out: FigureInDoc[] = [];
  const kids: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => kids.push({ node, pos }));
  kids.forEach(({ node, pos }, i) => {
    const meta = figureMeta(node);
    if (!meta) return;
    const cap = kids[i - 1] && CAPTION.test(kids[i - 1].node.textContent) ? kids[i - 1] : null;
    const imgAt = cap ? i - 2 : i - 1;
    const img = kids[imgAt] && isImage(kids[imgAt].node) ? kids[imgAt] : null;
    out.push({
      id: meta.id,
      number: out.length + 1,
      source: meta.source,
      adapted: meta.adapted,
      original: meta.original,
      commentPos: pos,
      captionPos: cap ? cap.pos : null,
      imagePos: img ? img.pos : null,
      caption: cap ? cap.node.textContent.replace(CAPTION, "") : "",
    });
  });
  return out;
}

/** Rewrite numbers that are out of step; null when all are right. */
function renumber(state: EditorState): Transaction | null {
  const figs = figuresOf(state.doc);
  const num = new Map(figs.map((f) => [f.id, f.number]));
  const edits: { from: number; to: number; text: string; marks: readonly import("@milkdown/kit/prose/model").Mark[] }[] = [];
  for (const f of figs) {
    if (f.captionPos === null) continue;
    const para = state.doc.nodeAt(f.captionPos)!;
    const first = para.firstChild;
    const m = first?.isText ? /^Figure (\d+|\?)/.exec(first.text!) : null;
    if (m && m[1] !== String(f.number)) edits.push({ from: f.captionPos + 1 + 7, to: f.captionPos + 1 + m[0].length, text: String(f.number), marks: first!.marks });
  }
  state.doc.descendants((node, pos) => {
    const ref = node.isText ? node.marks.find((m) => m.type.name === FIGREF) : null;
    if (!ref) return;
    const want = `Figure ${num.get(ref.attrs.id) ?? "?"}`;
    if (node.text !== want) edits.push({ from: pos, to: pos + node.nodeSize, text: want, marks: node.marks });
  });
  if (!edits.length) return null;
  const tr = state.tr;
  for (const e of edits.sort((a, b) => b.from - a.from)) tr.replaceWith(e.from, e.to, state.schema.text(e.text, e.marks));
  return tr.setMeta("addToHistory", false);
}

const key = new PluginKey("figures");

export const figurePlugin = $prose(
  () =>
    new Plugin({
      key,
      appendTransaction: (trs, _old, state) => (trs.some((t) => t.docChanged) && !trs.some(isRemote) ? renumber(state) : null),
      view: (view) => {
        // Numbers in a freshly opened document.
        queueMicrotask(() => {
          if (view.isDestroyed) return;
          const tr = renumber(view.state);
          if (tr) view.dispatch(tr);
        });
        return {};
      },
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          for (const f of figuresOf(state.doc)) {
            const node = (p: number | null, cls: string) => {
              if (p !== null) decos.push(Decoration.node(p, p + state.doc.nodeAt(p)!.nodeSize, { class: cls, "data-figure": f.id }));
            };
            node(f.commentPos, "simplesaurus-meta");
            node(f.imagePos, "figure-image");
            node(f.captionPos, "figure-caption");
          }
          return decos.length ? DecorationSet.create(state.doc, decos) : null;
        },
      },
    }),
);
