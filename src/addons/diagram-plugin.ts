// An add-on's blocks in the editor (the file's form: file-form.ts). The
// ```text drawing is linked to its hidden source by the hash of the
// drawing; while the add-on is on, the block shows the add-on's own
// drawing (its SVG) in place of the text, with Edit (the Diagram window)
// and Make plain text. With the add-on off, the text drawing shows, as it
// does in any editor. Deleting the drawing deletes its source.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { Mapping } from "@milkdown/kit/prose/transform";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { hash, makeAddonComment, parseAddonComment, type AddonSource } from "./file-form";
import { isRemote } from "../collab";

export interface AddonLink {
  block: number;
  comment: number;
  language: string;
  source: string;
}

function commentOf(node: PMNode | null | undefined): AddonSource | null {
  if (!node || node.type.name !== "paragraph" || node.childCount !== 1) return null;
  const child = node.firstChild!;
  return child.type.name === "html" ? parseAddonComment(child.attrs.value) : null;
}

const cache = new WeakMap<PMNode, AddonLink[]>();
export function addonLinks(doc: PMNode): AddonLink[] {
  const hit = cache.get(doc);
  if (hit) return hit;
  const comments: { pos: number; src: AddonSource }[] = [];
  const blocks: { pos: number; text: string; claimed: boolean }[] = [];
  doc.forEach((node, pos) => {
    const src = commentOf(node);
    if (src) comments.push({ pos, src });
    else if (node.type.name === "code_block") blocks.push({ pos, text: node.textContent, claimed: false });
  });
  const links: AddonLink[] = [];
  for (const { pos, src } of comments) {
    const b = blocks.find((x) => !x.claimed && hash(x.text) === src.hash);
    if (!b) continue;
    b.claimed = true;
    links.push({ block: b.pos, comment: pos, language: src.language, source: src.source });
  }
  links.sort((a, b) => a.block - b.block);
  cache.set(doc, links);
  return links;
}

/** Insert an add-on's block (its text drawing `art`, its `source` hidden)
 *  where the cursor is; returns where the drawing is. */
export function insertAddonDiagram(view: EditorView, language: string, art: string, source: string): number {
  const { state } = view;
  const { code_block, paragraph, html } = state.schema.nodes;
  if (!code_block || !paragraph || !html) return -1;
  const block = code_block.create({ language: "text" }, art ? state.schema.text(art) : null);
  const comment = paragraph.create(null, html.create({ value: makeAddonComment(language, art, source) }));
  const $from = state.selection.$from;
  const top = $from.depth >= 1 ? $from.before(1) : 0;
  const topNode = $from.depth >= 1 ? $from.node(1) : null;
  const tr = state.tr;
  let at: number;
  if (topNode && topNode.type.name === "paragraph" && topNode.content.size === 0) {
    at = top;
    tr.replaceWith(top, top + topNode.nodeSize, block);
  } else {
    at = topNode ? top + topNode.nodeSize : $from.pos;
    tr.insert(at, block);
  }
  tr.insert(tr.doc.content.size, comment);
  view.dispatch(tr.scrollIntoView());
  return at;
}

/** Give a linked block a new source and drawing. */
export function updateAddonDiagram(view: EditorView, link: AddonLink, art: string, source: string) {
  const { schema } = view.state;
  const block = view.state.doc.nodeAt(link.block)!;
  const tr = view.state.tr.replaceWith(link.block + 1, link.block + block.nodeSize - 1, art ? schema.text(art) : []);
  const cpos = tr.mapping.map(link.comment);
  tr.setNodeMarkup(cpos + 1, null, { value: makeAddonComment(link.language, art, source) });
  view.dispatch(tr);
}

/** Keep the drawing as plain text, forgetting its source. */
export function detachAddonDiagram(view: EditorView, link: AddonLink) {
  const c = view.state.doc.nodeAt(link.comment)!;
  view.dispatch(view.state.tr.delete(link.comment, link.comment + c.nodeSize));
}

const KEY = new PluginKey<AddonLink[]>("addon-diagrams");

/** Refresh the hash after the drawing is edited by hand (the add-on off),
 *  and delete the source when its drawing is deleted. */
function sync(trs: readonly Transaction[], oldState: EditorState, newState: EditorState): Transaction | null {
  if (!trs.some((t) => t.docChanged) || trs.some(isRemote)) return null;
  const mapping = new Mapping();
  trs.forEach((t) => mapping.appendMapping(t.mapping));
  const tr = newState.tr;
  const deletions: [number, number][] = [];
  for (const link of addonLinks(oldState.doc)) {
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
    if (hash(bnode.textContent) !== src.hash) tr.setNodeMarkup(tr.mapping.map(c.pos) + 1, null, { value: makeAddonComment(src.language, bnode.textContent, src.source) });
  }
  for (const [from, to] of deletions.sort((a, b) => b[0] - a[0])) tr.delete(tr.mapping.map(from), tr.mapping.map(to));
  return tr.docChanged ? tr.setMeta("addToHistory", true) : null;
}

export interface AddonDiagramHooks {
  /** The block's kind's name and its add-on's, if an add-on that is on draws it. */
  kindOf: (language: string) => { title: string; addon: string } | null;
  /** Draw it (the add-on's drawing, or what went wrong). */
  draw: (language: string, source: string, apply: (el: HTMLElement) => void) => void;
  edit: (view: EditorView, link: AddonLink) => void;
}

export function addonDiagrams(hooks: AddonDiagramHooks) {
  return $prose(
    () =>
      new Plugin<AddonLink[]>({
        key: KEY,
        state: {
          init: (_, state) => addonLinks(state.doc),
          apply: (tr, prev, _old, state) => (tr.docChanged || tr.getMeta(KEY) ? addonLinks(state.doc) : prev),
        },
        appendTransaction: sync,
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            for (const link of KEY.getState(state) ?? []) {
              const block = state.doc.nodeAt(link.block)!;
              const kind = hooks.kindOf(link.language);
              // Off: the text drawing shows, as in any editor.
              decos.push(Decoration.node(link.block, link.block + block.nodeSize, { class: kind ? "diagram-block addon-drawn" : "diagram-block" }));
              decos.push(
                Decoration.widget(
                  link.block,
                  (view, getPos) => {
                    const box = document.createElement("div");
                    box.className = "addon-diagram";
                    box.contentEditable = "false";
                    const bar = document.createElement("div");
                    bar.className = "diagram-bar";
                    const label = document.createElement("span");
                    label.textContent = kind ? `◇ ${kind.title}` : `◇ ${link.language} (its add-on is off: turn it on in Settings → Add-ons)`;
                    const current = () => addonLinks(view.state.doc).find((l) => l.block === getPos()) ?? null;
                    const edit = document.createElement("button");
                    edit.textContent = "Edit";
                    edit.addEventListener("mousedown", (e) => {
                      e.preventDefault();
                      const l = current();
                      if (l) hooks.edit(view, l);
                    });
                    const detach = document.createElement("button");
                    detach.textContent = "Make plain text";
                    detach.title = "Keep the drawing as text, forget its source";
                    detach.addEventListener("mousedown", (e) => {
                      e.preventDefault();
                      const l = current();
                      if (l) detachAddonDiagram(view, l);
                    });
                    bar.append(...(kind ? [label, edit, detach] : [label, detach]));
                    box.append(bar);
                    if (kind) {
                      const drawing = document.createElement("div");
                      drawing.className = "addon-diagram-drawing";
                      drawing.textContent = "Drawing…";
                      drawing.addEventListener("dblclick", () => {
                        const l = current();
                        if (l) hooks.edit(view, l);
                      });
                      hooks.draw(link.language, link.source, (el) => drawing.replaceChildren(el));
                      box.append(drawing);
                    }
                    return box;
                  },
                  { side: -1, key: `addon-${link.language}-${hash(link.source)}-${kind ? "on" : "off"}`, ignoreSelection: true },
                ),
              );
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
      }),
  );
}

/** Draw the blocks again: an add-on was turned on or off. */
export function refreshAddonDiagrams(view: EditorView) {
  view.dispatch(view.state.tr.setMeta(KEY, true).setMeta("addToHistory", false));
}
