// Diagrams in the document.
//
// On disk a diagram is two things:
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
import { isRemote } from "../collab";
export { hash, makeComment };

function commentOf(node: PMNode | null | undefined): Source | null {
  if (!node || node.type.name !== "paragraph" || node.childCount !== 1) return null;
  const child = node.firstChild!;
  return child.type.name === "html" ? parseComment(child.attrs.value) : null;
}

export interface Link {
  block: number;
  comment: number;
  kind: DiagramKind;
  source: string;
  handEdited: boolean;
}

const linkCache = new WeakMap<PMNode, Link[]>();
export function findLinks(doc: PMNode): Link[] {
  const hit = linkCache.get(doc);
  if (hit) return hit;
  const comments: { pos: number; src: Source }[] = [];
  const blocks: { pos: number; text: string; claimed: boolean }[] = [];
  doc.forEach((node, pos) => {
    const src = commentOf(node);
    if (src) comments.push({ pos, src });
    else if (node.type.name === "code_block") blocks.push({ pos, text: node.textContent, claimed: false });
  });
  const links: Link[] = [];
  for (const { pos, src } of comments) {
    const b = blocks.find((b) => !b.claimed && hash(b.text) === src.hash);
    if (!b) continue;
    b.claimed = true;
    links.push({
      block: b.pos,
      comment: pos,
      kind: src.kind,
      source: src.source,
      // Art from an older renderer differs too, without being edited.
      handEdited: src.renderer >= RENDERER && render(src.kind, src.source) !== b.text,
    });
  }
  linkCache.set(doc, links);
  return links;
}

// --------------------------------------------------------------- commands

/** Insert a new diagram at the cursor; returns where its drawing is. */
export function insertDiagram(view: EditorView, kind: DiagramKind, source: string): number {
  const { state } = view;
  const { schema } = state;
  const art = render(kind, source);
  const block = schema.nodes.code_block.create({ language: "text" }, art ? schema.text(art) : null);
  const comment = schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: makeComment(kind, art, source) }));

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
  tr = tr.insert(tr.doc.content.size, comment);
  view.dispatch(tr.scrollIntoView());
  return at;
}

/** The figure a diagram's drawing belongs to (its caption), if any. */
export function diagramFigure(doc: PMNode, blockPos: number) {
  return figuresOf(doc).find((f) => f.imagePos === blockPos) ?? null;
}

/** Give a diagram a caption (making it a numbered figure), change it, or
 *  with an empty caption, remove it. The caption goes under the drawing;
 *  its details (figures.ts) at the end of the document. */
export function setDiagramCaption(view: EditorView, blockPos: number, caption: string) {
  const { state } = view;
  const { schema } = state;
  const fig = diagramFigure(state.doc, blockPos);
  const text = caption.trim().replace(/\.$/, "");
  const para = schema.nodes.paragraph.create(null, [schema.text("Figure 0.", [schema.marks.emphasis.create()]), schema.text(` ${text}.`)]);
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
  let tr = view.state.tr.replaceWith(link.block + 1, link.block + block.nodeSize - 1, art ? schema.text(art) : []);
  const cpos = tr.mapping.map(link.comment);
  tr = tr.setNodeMarkup(cpos + 1, null, { value: makeComment(kind, art, source) });
  view.dispatch(tr);
}

/** Turn a diagram into a plain code block by dropping its source. */
export function detachDiagram(view: EditorView, link: Link) {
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
  for (const link of findLinks(oldState.doc)) {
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
              decos.push(Decoration.node(link.block, link.block + block.nodeSize, { class: "diagram-block" }));
              const name = KINDS.find((k) => k.kind === link.kind)!.name;
              decos.push(
                Decoration.widget(
                  link.block,
                  (view, getPos) => {
                    const bar = document.createElement("div");
                    bar.className = "diagram-bar";
                    bar.contentEditable = "false";
                    const label = document.createElement("span");
                    label.textContent = `◇ ${/chart/i.test(name) ? name : `${name} diagram`}${link.handEdited ? " · edited by hand" : ""}`;
                    if (link.handEdited) label.title = "Editing it again will regenerate it from its source.";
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
                    edit.addEventListener("mousedown", (e) => {
                      e.preventDefault();
                      const l = current();
                      if (l) openEditor(view, l);
                    });
                    detach.addEventListener("mousedown", (e) => {
                      e.preventDefault();
                      const l = current();
                      if (l) detachDiagram(view, l);
                    });
                    bar.append(label, edit, detach);
                    return bar;
                  },
                  { side: -1, key: `diagram-${link.kind}-${hash(link.source)}-${link.handEdited}`, ignoreSelection: true },
                ),
              );
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
  );
}
