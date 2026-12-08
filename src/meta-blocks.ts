// The hidden blocks (format/meta.ts) in the editor: each is a paragraph
// holding one html node. Finding them, replacing them, and keeping them out
// of sight, in one place for every feature that keeps one.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { parseMeta, propertyKeys, type Meta, type MetaKind } from "./format/meta";
import { widget } from "./a11y/widgets";

/** A change the app makes on its own (not the writer's edit): Suggesting
 *  mode leaves it alone instead of turning it into a suggestion. */
export const INTERNAL = "review-internal";
export const markInternal = (tr: Transaction) => tr.setMeta(INTERNAL, true);

export interface FoundMeta {
  pos: number;
  size: number;
  meta: Meta;
}

/** The block a top-level node is, if it is one. */
export function metaOf(node: PMNode): Meta | null {
  if (node.type.name !== "paragraph" || node.childCount !== 1 || node.firstChild!.type.name !== "html") return null;
  return parseMeta(String(node.firstChild!.attrs.value));
}

const cache = new WeakMap<PMNode, FoundMeta[]>();

/** Every hidden block in the document (cached per document version). */
export function allMeta(doc: PMNode): FoundMeta[] {
  let found = cache.get(doc);
  if (!found) {
    found = [];
    doc.forEach((node, pos) => {
      const meta = metaOf(node);
      if (meta) found!.push({ pos, size: node.nodeSize, meta });
    });
    cache.set(doc, found);
  }
  return found;
}

export const findMeta = (doc: PMNode, kind: MetaKind) => allMeta(doc).filter((f) => f.meta.kind === kind);
/** The last block of `kind` (if a file has two, the last one counts). */
export const lastMeta = (doc: PMNode, kind: MetaKind): Meta | undefined => findMeta(doc, kind).at(-1)?.meta;

/** In `tr`: every block of `kind` replaced by `block` at the end of the
 *  document (null: removed). Marked as the app's own change. */
export function replaceMeta(tr: Transaction, kind: MetaKind, block: string | null): Transaction {
  for (const f of findMeta(tr.doc, kind).reverse()) tr.delete(f.pos, f.pos + f.size);
  if (block) {
    const { schema } = tr.doc.type;
    tr.insert(tr.doc.content.size, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: block })));
  }
  return markInternal(tr);
}

const hidden = new WeakMap<PMNode, DecorationSet>();

/** A quiet line at the top of a document with front matter (Obsidian's
 *  Properties, kept in a hidden block): which properties it has. Read-only:
 *  they're edited elsewhere. */
function propertiesHint(keys: string[]): HTMLElement {
  const line = document.createElement("div");
  line.className = "doc-properties";
  line.contentEditable = "false";
  const shown = keys.length > 6 ? [...keys.slice(0, 6), "…"] : keys;
  line.textContent = keys.length ? `Properties: ${shown.join(", ")}` : "Properties";
  line.title = "This document has front matter (properties), kept as it is at the top of its file. Edit it in another editor.";
  line.style.cssText = "color: var(--muted); font: 12px/1.6 var(--font-ui); margin: 0 0 8px; user-select: none;";
  return line;
}

/** Keeps every hidden block out of sight. */
export const metaHide = $prose(
  () =>
    new Plugin({
      key: new PluginKey("meta-hide"),
      props: {
        decorations(state) {
          let set = hidden.get(state.doc);
          if (!set) {
            const found = allMeta(state.doc);
            const props = found.filter((f) => f.meta.kind === "properties").at(-1);
            const keys = props ? propertyKeys(props.meta) : [];
            set = DecorationSet.create(state.doc, [
              ...found.map((f) => Decoration.node(f.pos, f.pos + f.size, { class: "simplesaurus-meta" })),
              ...(props ? [widget("properties-hint", 0, () => propertiesHint(keys), { side: -1, key: `properties:${keys.join(",")}`, ignoreSelection: true })] : []),
            ]);
            hidden.set(state.doc, set);
          }
          return set;
        },
      },
    }),
);
