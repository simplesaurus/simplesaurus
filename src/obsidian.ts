// Obsidian's own syntax, kept as it was written when a note is saved.
//
// The Markdown writer escapes any "[" that could start a link, which turns
// a wikilink "[[Note]]" into "\[\[Note]]" (no longer a link in Obsidian)
// and a callout "> [!note]" into a plain quote. These are written as they
// are instead:
//
//   [[Note]]  [[Folder/Note|shown]]  [[Note#Heading]]  [[Note#^block]]
//   ![[Diagram.png]]  [[fig:id]] (a figure placeholder, figures.ts)
//   > [!note] Title   > [!tip]- Folded   (the start of a quote's first line)
//
// Maths (`$x^2$`) is also text in the editor (maths.ts) and is written as it
// is: TeX's backslashes, underscores and brackets aren't Markdown escapes.
//
// Only the text writer changes: the editor shows them as plain text. YAML
// front matter (Obsidian's Properties) is kept by format/meta.ts.

import type { Ctx } from "@milkdown/kit/ctx";
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Options } from "remark-stringify";
import { mathSpans } from "./format/maths";

type Handle = NonNullable<NonNullable<Options["handlers"]>["text"]>;

/** A wikilink or embed: "[[" to the next "]]", on one line, no brackets inside. */
const WIKILINK = /!?\[\[[^[\]\n]+\]\]/g;
/** A callout's marker, at the start of a quote's first paragraph. */
const CALLOUT = /^\[![\w-]+\][+-]?/;

/** The text writer `base`, writing wikilinks, embeds and callout markers
 *  as they are and escaping the rest of the text as before. */
export function obsidianText(base: Handle): Handle {
  return (node, parent, state, info) => {
    const value: string = node.value;
    const raw: [number, number][] = [];
    // A callout: this text starts a paragraph in a quote.
    if (state.stack.includes("blockquote") && parent?.type === "paragraph" && parent.children[0] === node) {
      const m = CALLOUT.exec(value);
      if (m) raw.push([0, m[0].length]);
    }
    if (value.includes("[[")) {
      for (const m of value.matchAll(WIKILINK)) if (!raw.length || m.index! >= raw.at(-1)![1]) raw.push([m.index!, m.index! + m[0].length]);
    }
    const maths = mathSpans(value);
    for (const m of maths) if (!raw.some(([a, b]) => m.from < b && m.to > a)) raw.push([m.from, m.to]);
    if (!raw.length) return base(node, parent, state, info);
    raw.sort((a, b) => a[0] - b[0]);
    // In a table a "|" (a wikilink's alias) is still escaped, as Obsidian writes it.
    const cell = state.stack.includes("tableCell");
    let out = "";
    let at = 0;
    const plain = (to: number) => {
      if (to <= at) return;
      const text = value.slice(at, to);
      const before = at === 0 ? info.before : value[at - 1];
      const after = to === value.length ? info.after : value[to];
      // Milkdown's own text writer keeps trailing spaces of plain text as they are.
      out += /^[^*_\\]*\s+$/.test(text) && to === value.length ? text : state.safe(text, { ...info, before, after, encode: [] });
    };
    for (const [a, b] of raw) {
      plain(a);
      const piece = value.slice(a, b);
      // (In maths, a "|" written "\|" in the table stays so.)
      out += cell ? piece.replace(maths.some((m) => m.from === a) ? /(?<!\\)\|/g : /\|/g, "\\|") : piece;
      at = b;
    }
    plain(value.length);
    return out;
  };
}

/** Set up the editor's Markdown writer (before the editor is made). */
export function obsidianStringify(ctx: Ctx) {
  ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, handlers: { ...o.handlers, text: obsidianText(o.handlers!.text!) } }));
}
