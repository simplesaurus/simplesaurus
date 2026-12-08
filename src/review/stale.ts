// A suggestion or note written as a quote (file-form.ts) that the app
// couldn't place: its words aren't in the paragraph above it any more, or
// are there more than once, and a suggestion is never put on a guess. It
// stays in the document as a quote; this marks it and offers to remove it.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { el } from "../ui";
import { widget } from "../a11y/widgets";

const STALE = /^(?:Suggested edit|Note on “[\s\S]*?”)(?: \([^)\n]*\))?:/;

/** The top-level quotes that are suggestions or notes left unplaced. */
export function staleQuotes(doc: PMNode): { pos: number; size: number }[] {
  const out: { pos: number; size: number }[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name === "blockquote" && STALE.test(node.textContent)) out.push({ pos, size: node.nodeSize });
  });
  return out;
}

function bar(view: EditorView, getPos: () => number | undefined) {
  const b = el("div", "stale-review");
  b.contentEditable = "false";
  b.append(el("span", undefined, "This suggestion's words aren't in the paragraph above any more, or are there more than once, so it isn't shown in the text. Change the quote's words, or remove it."));
  const remove = el("button", "text-button", "Remove");
  remove.type = "button";
  remove.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const at = getPos();
    if (at === undefined || !view.editable) return;
    const quote = view.state.doc.nodeAt(at);
    if (quote?.type.name === "blockquote") view.dispatch(view.state.tr.delete(at, at + quote.nodeSize));
  });
  b.append(remove);
  return b;
}

const cache = new WeakMap<PMNode, DecorationSet>();

export const staleReviewPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey("stale-review"),
      props: {
        decorations(state) {
          const hit = cache.get(state.doc);
          if (hit) return hit;
          const decos = staleQuotes(state.doc).flatMap((q) => [
            // The bar sits on the quote's first line, so Remove finds the quote just after it.
            widget("stale-review", q.pos, (view, getPos) => bar(view, () => (getPos() === undefined ? undefined : getPos())), { side: -1, key: `stale-${q.pos}`, ignoreSelection: true }),
            Decoration.node(q.pos, q.pos + q.size, { class: "stale-review-quote" }),
          ]);
          const set = DecorationSet.create(state.doc, decos);
          cache.set(state.doc, set);
          return set;
        },
      },
    }),
);
