// A heading written the older way: a line of text, then a row of "=" under
// it ("Title", Enter, "=====", Enter), as in early Markdown and
// reStructuredText. A file written that way is read as headings by the
// parser; this is the same for typing. The row goes, the line above it
// becomes the heading, and the cursor is on a new line under it. Only "=":
// a row of "-" already becomes a dividing line as it is typed.

import { keymap } from "@milkdown/kit/prose/keymap";
import { TextSelection, type Command } from "@milkdown/kit/prose/state";
import { $prose } from "@milkdown/kit/utils";

/** Whether `text` is a row that underlines a heading: three or more "=". */
export const underlines = (text: string): boolean => /^={3,}$/.test(text.trim());

/** Enter at the end of a row of "=" under a paragraph of text. */
export const underlineToHeading: Command = (state, dispatch) => {
  const sel = state.selection;
  if (!(sel instanceof TextSelection) || !sel.empty) return false;
  const $h = sel.$head;
  const row = $h.parent;
  if (row.type.name !== "paragraph" || $h.parentOffset !== row.content.size || !underlines(row.textContent)) return false;
  const above = state.doc.resolve($h.before()).nodeBefore;
  const heading = state.schema.nodes.heading;
  if (!heading || above?.type.name !== "paragraph" || !above.textContent.trim()) return false;
  if (dispatch) {
    const aboveAt = $h.before() - above.nodeSize;
    const tr = state.tr.setBlockType(aboveAt + 1, aboveAt + 1, heading, { level: 1 });
    // The row itself: emptied, and the cursor left in it.
    tr.delete($h.start(), $h.end());
    dispatch(tr.setSelection(TextSelection.create(tr.doc, tr.mapping.map($h.start()))).scrollIntoView());
  }
  return true;
};

export const underlineHeading = $prose(() => keymap({ Enter: underlineToHeading }));
