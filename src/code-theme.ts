// Colours for code in code blocks, in place of Crepe's default (One Dark in
// both light and dark mode, which draws names in red: hard to read on a
// dark page, and for colour-blind readers in either). No red or green, and
// no meaning by colour alone: keywords are bold, comments italic. The
// colours are tokens in style.css (--code-*), so each theme has its own.
//
// The one exception is a diff (a ```diff block): its added lines are tinted
// green and its removed lines red, across the whole line, as Slack, GitHub
// and every review tool show one. The + and - at the start of each line
// still say which is which without the colour.

import { HighlightStyle, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const style = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.operatorKeyword, t.definitionKeyword, t.moduleKeyword, t.modifier], color: "var(--code-keyword)", fontWeight: "600" },
  { tag: [t.string, t.special(t.string), t.regexp, t.character, t.number, t.bool, t.null, t.atom, t.url], color: "var(--code-literal)" },
  { tag: [t.comment, t.lineComment, t.blockComment, t.docComment], color: "var(--code-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace, t.tagName, t.attributeName, t.meta, t.annotation], color: "var(--code-type)" },
  { tag: [t.heading], fontWeight: "600" },
  { tag: [t.emphasis], fontStyle: "italic" },
  { tag: [t.strong], fontWeight: "600" },
  { tag: [t.link], textDecoration: "underline" },
  { tag: [t.invalid], textDecoration: "underline wavy" },
]);

const ADDED = Decoration.line({ class: "cm-diff-added" });
const REMOVED = Decoration.line({ class: "cm-diff-removed" });

/** Which of a diff's lines were added and removed: the diff language marks
 *  a whole line as one or the other, and no other language uses those marks. */
function diffLines(view: EditorView): DecorationSet {
  const tree = syntaxTree(view.state);
  const out = [];
  for (const { from, to } of view.visibleRanges) {
    for (let pos = from; pos <= to; ) {
      const line = view.state.doc.lineAt(pos);
      const name = line.length ? tree.resolveInner(line.from, 1).name : "";
      if (name === "inserted") out.push(ADDED.range(line.from));
      else if (name === "deleted") out.push(REMOVED.range(line.from));
      pos = line.to + 1;
    }
  }
  return Decoration.set(out);
}

const diffTint = ViewPlugin.fromClass(
  class {
    lines: DecorationSet;
    constructor(view: EditorView) {
      this.lines = diffLines(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.startState) !== syntaxTree(u.state)) this.lines = diffLines(u.view);
    }
  },
  { decorations: (v) => v.lines },
);

/** The code block theme: the colours above, text and cursor in the page's own. */
export const codeTheme = [
  EditorView.theme({
    "&": { color: "var(--text)", backgroundColor: "transparent" },
    ".cm-content": { caretColor: "var(--text)" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
    ".cm-diff-added": { backgroundColor: "color-mix(in srgb, var(--suggest) 16%, transparent)" },
    ".cm-diff-removed": { backgroundColor: "color-mix(in srgb, var(--suggest-del) 16%, transparent)" },
  }),
  syntaxHighlighting(style),
  diffTint,
];
