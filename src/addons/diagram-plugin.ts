// An add-on's blocks in the editor (the file's form: file-form.ts): a code
// block in an add-on's language. While the add-on is on, the block shows
// the add-on's own drawing (its SVG) in place of its text, with Edit (the
// Diagram window) and Make plain text. With the add-on off, the text shows:
// the drawing and its source, as in any editor.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { widget } from "../a11y/widgets";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { KINDS } from "../diagrams/render";
import { hash } from "../diagrams/format";
import { SOURCE_LINE, blockText, splitBlock } from "./file-form";

export interface AddonLink {
  block: number;
  language: string;
  source: string;
}

export interface AddonDiagramHooks {
  /** The block's kind's name and its add-on's, if an add-on that is on draws it. */
  kindOf: (language: string) => { title: string; addon: string } | null;
  /** Draw it (the add-on's drawing, or what went wrong). */
  draw: (language: string, source: string, apply: (el: HTMLElement) => void) => void;
  edit: (view: EditorView, link: AddonLink) => void;
}

/** The add-on blocks in `doc`: those in a language an add-on that is on
 *  draws, and those drawn by one that is off (they have the source line). */
export function addonLinks(doc: PMNode, kindOf: AddonDiagramHooks["kindOf"]): AddonLink[] {
  const links: AddonLink[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name !== "code_block") return;
    const language = String(node.attrs.language ?? "").trim().toLowerCase();
    if (!language || language === "text" || KINDS.some(k => k.kind === language)) return;
    if (!kindOf(language) && !node.textContent.split("\n").includes(SOURCE_LINE)) return;
    links.push({ block: pos, language, source: splitBlock(node.textContent).source });
  });
  return links;
}

/** Insert an add-on's block where the cursor is; returns where it is. */
export function insertAddonDiagram(view: EditorView, language: string, art: string, source: string): number {
  const { state } = view;
  const type = state.schema.nodes.code_block;
  if (!type) return -1;
  const block = type.create({ language }, state.schema.text(blockText(art, source)));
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
  view.dispatch(tr.scrollIntoView());
  return at;
}

/** Give a block a new source and drawing. */
export function updateAddonDiagram(view: EditorView, link: AddonLink, art: string, source: string) {
  const block = view.state.doc.nodeAt(link.block);
  if (!block) return;
  view.dispatch(view.state.tr.replaceWith(link.block + 1, link.block + block.nodeSize - 1, view.state.schema.text(blockText(art, source))));
}

/** Keep the drawing as plain text, without its source. */
export function detachAddonDiagram(view: EditorView, link: AddonLink) {
  const block = view.state.doc.nodeAt(link.block);
  if (!block) return;
  const { art, source } = splitBlock(block.textContent);
  const text = art ?? source;
  const tr = view.state.tr.replaceWith(link.block + 1, link.block + block.nodeSize - 1, text ? view.state.schema.text(text) : []);
  view.dispatch(tr.setNodeMarkup(link.block, null, { ...block.attrs, language: "text" }));
}

const KEY = new PluginKey<AddonLink[]>("addon-diagrams");

export function addonDiagrams(hooks: AddonDiagramHooks) {
  return $prose(
    () =>
      new Plugin<AddonLink[]>({
        key: KEY,
        state: {
          init: (_, state) => addonLinks(state.doc, hooks.kindOf),
          apply: (tr, prev, _old, state) => (tr.docChanged || tr.getMeta(KEY) ? addonLinks(state.doc, hooks.kindOf) : prev),
        },
        props: {
          decorations(state) {
            const decos: Decoration[] = [];
            for (const link of KEY.getState(state) ?? []) {
              const block = state.doc.nodeAt(link.block)!;
              const kind = hooks.kindOf(link.language);
              // Off: the text shows, as in any editor.
              decos.push(Decoration.node(link.block, link.block + block.nodeSize, { class: kind ? "diagram-block addon-drawn" : "diagram-block" }));
              decos.push(
                widget("addon-diagram", link.block,
                  (view, getPos) => {
                    const box = document.createElement("div");
                    box.className = "addon-diagram";
                    box.contentEditable = "false";
                    const bar = document.createElement("div");
                    bar.className = "diagram-bar";
                    const label = document.createElement("span");
                    label.textContent = kind ? `◇ ${kind.title}` : `◇ ${link.language} (its add-on is off: turn it on in Settings → Add-ons)`;
                    const current = () => addonLinks(view.state.doc, hooks.kindOf).find((l) => l.block === getPos()) ?? null;
                    const edit = document.createElement("button");
                    edit.textContent = "Edit";
                    edit.addEventListener("mousedown", (e) => {
                      e.preventDefault();
                      const l = current();
                      if (l) hooks.edit(view, l);
                    });
                    const detach = document.createElement("button");
                    detach.textContent = "Make plain text";
                    detach.title = "Keep the drawing as text, without its source";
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
