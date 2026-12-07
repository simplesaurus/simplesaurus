// The labels of numbered lists ("1.", "2.", …) kept in order, as
// Milkdown's own plugin for it does (sync-list-order-plugin, which this
// replaces: crepe.ts), but a block at a time. Milkdown's walks the whole
// document after every change; here a block found in order is remembered,
// and an edit leaves every other block the same object (per-block.ts), so
// a key typed in a paragraph looks at that paragraph alone.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { bulletListSchema, listItemSchema, orderedListSchema } from "@milkdown/kit/preset/commonmark";
import { descend } from "./per-block";

export const listOrder = $prose((ctx) => {
  /** Top-level blocks whose lists need nothing done. */
  const inOrder = new WeakSet<PMNode>();
  const sync = (trs: readonly Transaction[], _old: EditorState, state: EditorState): Transaction | null => {
    if (!state.selection || trs.some((tr) => tr.getMeta("addToHistory") === false || !tr.isGeneric)) return null;
    const ordered = orderedListSchema.type(ctx);
    const bullet = bulletListSchema.type(ctx);
    const item = listItemSchema.type(ctx);
    /** Is the label what its place in the list makes it? (Sets it if not.) */
    const relabel = (attrs: Record<string, unknown>, index: number, order = 1) => {
      const want = `${index + order}.`;
      if (attrs.label === want) return false;
      attrs.label = want;
      return true;
    };
    let tr = state.tr;
    let changed = false;
    state.doc.forEach((block, at) => {
      if (inOrder.has(block)) return;
      const before = changed;
      changed = false;
      // (descend gives no parent or index: they are found from the position.)
      descend(block, at, (node, pos) => {
        if (node.type === bullet) {
          // A bullet list whose first item is numbered is a numbered list.
          const first = node.maybeChild(0);
          if (first?.type === item && first.attrs.listType === "ordered") {
            changed = true;
            tr.setNodeMarkup(pos, ordered, { spread: true });
            node.forEach((child, offset, index) => {
              if (child.type !== item) return;
              const attrs = { ...child.attrs };
              if (relabel(attrs, index)) tr = tr.setNodeMarkup(pos + 1 + offset, undefined, attrs);
            });
          }
        } else if (node.type === item) {
          const $pos = state.doc.resolve(pos);
          const parent = $pos.parent;
          if (parent.type !== ordered) return;
          const attrs = { ...node.attrs };
          let wrong = false;
          if (attrs.listType !== "ordered") {
            attrs.listType = "ordered";
            wrong = true;
          }
          if (parent.maybeChild(0)) wrong = relabel(attrs, $pos.index(), Number(parent.attrs.order ?? 1));
          if (wrong) {
            tr = tr.setNodeMarkup(pos, undefined, attrs);
            changed = true;
          }
        }
      });
      if (!changed) inOrder.add(block);
      changed ||= before;
    });
    return changed ? tr.setMeta("addToHistory", false) : null;
  };
  return new Plugin({ key: new PluginKey("list-order"), appendTransaction: sync });
});
