// <mark>text</mark> in a file (from another editor, or an older Simplesaurus)
// shows as highlighted text and is written back unchanged. Simplesaurus has no
// tool for making highlights. The <mark> tags are turned into this mark on
// load and back on save by review/model.ts.

import { $markSchema } from "@milkdown/kit/utils";
import { HIGHLIGHT } from "./review/model";

export const highlightMark = $markSchema(HIGHLIGHT, () => ({
  inclusive: false,
  parseDOM: [{ tag: "mark" }],
  toDOM: () => ["mark", { class: "highlight" }, 0],
  parseMarkdown: { match: () => false, runner: () => {} },
  // Written as <mark> by toFileDoc; Milkdown's own serializer passes the text through.
  toMarkdown: { match: (m) => m.type.name === HIGHLIGHT, runner: () => {} },
}));
