// Clicking the blank space below the last line of a page puts the cursor at
// the end of the text, as in Google Docs.
//
// Without this the click lands beside Simplesaurus's hidden metadata paragraphs
// (diagram sources, archived links) at the end of the document, where no
// cursor can go, and the browser falls back to the top of the page. The
// same hidden paragraphs also stop the editor's usual "spare empty line"
// after a final table or diagram, so one is added here when needed.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";

/** A paragraph holding only an HTML comment: Simplesaurus metadata, never shown. */
export const isHiddenMeta = (n: PMNode) =>
  n.type.name === "paragraph" && n.childCount === 1 && n.firstChild!.type.name === "html" && /^\s*<!--/.test(n.firstChild!.attrs.value);

/** Bibliography entries are end matter: clicks below the text skip them. */
const isEndMatter = (n: PMNode) => isHiddenMeta(n) || n.type.name === "footnote_definition";

/** The last block of body text: its index and position. */
function lastBody(doc: PMNode): { node: PMNode; pos: number } | null {
  let found: { node: PMNode; pos: number } | null = null;
  doc.forEach((node, pos) => {
    if (!isEndMatter(node)) found = { node, pos };
  });
  return found;
}

/** Put the cursor at the end of the body text, adding an empty paragraph
 *  after a final table / code block / diagram. */
export function caretToEnd(view: EditorView) {
  const { state } = view;
  const last = lastBody(state.doc);
  let tr = state.tr;
  if (!last) {
    tr = tr.insert(0, state.schema.nodes.paragraph.create());
    tr = tr.setSelection(TextSelection.create(tr.doc, 1));
  } else if (last.node.type.name === "paragraph" || last.node.type.name === "heading") {
    tr = tr.setSelection(TextSelection.create(tr.doc, last.pos + last.node.nodeSize - 1));
  } else if (last.node.isTextblock || last.node.type.name === "code_block" || last.node.type.name === "table" || last.node.isAtom) {
    const after = last.pos + last.node.nodeSize;
    tr = tr.insert(after, state.schema.nodes.paragraph.create());
    tr = tr.setSelection(TextSelection.create(tr.doc, after + 1));
  } else {
    // Lists, quotes: the end of their last line.
    tr = tr.setSelection(TextSelection.near(tr.doc.resolve(last.pos + last.node.nodeSize - 1), -1));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

export const pageClick = $prose(
  () =>
    new Plugin({
      key: new PluginKey("page-click"),
      props: {
        handleDOMEvents: {
          mousedown(view, event) {
            // Only clicks on the page itself, not on any block in it.
            if (event.target !== view.dom || event.button !== 0) return false;
            const last = lastBody(view.state.doc);
            const dom = last ? (view.nodeDOM(last.pos) as HTMLElement | null) : null;
            const bottom = dom?.getBoundingClientRect().bottom ?? -Infinity;
            if (event.clientY <= bottom) return false;
            event.preventDefault();
            caretToEnd(view);
            return true;
          },
        },
      },
    }),
);
