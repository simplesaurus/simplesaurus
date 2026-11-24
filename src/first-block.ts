// The document's first block carries the class "first-block", so a title at
// the very top has no top margin (style.css) whichever of the editor's
// invisible helpers (the virtual cursor, the selection ink, the page gaps)
// come before it. A selector over siblings did this before: in Chromium,
// with the cursor's element changing on each move, it made every change
// restyle the whole document, which a document with many formulas (each
// dozens of elements) felt on every keystroke and while opening.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";

export const firstBlock = $prose(
  () =>
    new Plugin({
      key: new PluginKey("first-block"),
      props: {
        decorations(state) {
          const first = state.doc.firstChild;
          return first ? DecorationSet.create(state.doc, [Decoration.node(0, first.nodeSize, { class: "first-block" })]) : null;
        },
      },
    }),
);
