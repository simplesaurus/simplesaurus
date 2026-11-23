// Colours for code in code blocks, in place of Crepe's default (One Dark in
// both light and dark mode, which draws names in red: hard to read on a
// dark page, and for colour-blind readers in either). No red or green, and
// no meaning by colour alone: keywords are bold, comments italic. The
// colours are tokens in style.css (--code-*), so each theme has its own.

import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { EditorView } from "@codemirror/view";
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

/** The code block theme: the colours above, text and cursor in the page's own. */
export const codeTheme = [
  EditorView.theme({
    "&": { color: "var(--text)", backgroundColor: "transparent" },
    ".cm-content": { caretColor: "var(--text)" },
    ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text)" },
  }),
  syntaxHighlighting(style),
];
