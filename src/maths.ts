// Maths in the editor: `$…$` and `$$` blocks, as Obsidian writes them
// (the syntax and the dollar rule: format/maths.ts).
//
// Inline maths is the text itself: "$x^2$" in a paragraph is those five
// characters, so it is saved, found, copied and shared live as written.
// A block is a `math_block` node whose text is the TeX between the `$$`
// lines. A dollar sign written `\$` in the file carries the escaped-dollar
// mark, so it is written back that way and never starts maths; any other
// dollar sign is written as it is, unless it would then read as maths
// (`withEscapedDollars`, when the file is written).

import { $markSchema, $nodeSchema, $remark } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Node as PMNode, Schema } from "@milkdown/kit/prose/model";
import { Transform } from "@milkdown/kit/prose/transform";
import { mathFromMarkdown } from "mdast-util-math";
import type { Options as StringifyOptions } from "remark-stringify";
import { dollarsToEscape, mathSyntax } from "./format/maths";

export const MATH_BLOCK = "math_block";
export const ESCAPED_DOLLAR = "escaped_dollar";

// ------------------------------------------------------------ the file

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
}

type Handle = NonNullable<NonNullable<StringifyOptions["handlers"]>["text"]>;

/** A block: `$$`, the TeX, `$$` (more dollars when the TeX has a run of them). */
const writeBlock: Handle = (node) => {
  const tex: string = node.value ?? "";
  const longest = Math.max(0, ...(tex.match(/\$+/g) ?? []).map((r: string) => r.length));
  const fence = "$".repeat(Math.max(2, longest + 1));
  return `${fence}\n${tex ? `${tex}\n` : ""}${fence}`;
};

/** `\$`, for each dollar sign that was written so (or must be). */
const writeEscaped: Handle = (node, _parent, state, info) =>
  (node.children as MdNode[])
    .map((c) => c.value ?? "")
    .join("")
    .split("$")
    .map((part) => (part ? state.safe(part, info) : ""))
    .join("\\$");

/** Reading and writing maths in Markdown. Inline maths becomes text, as it
 *  was in the file; `\$` becomes a `$` with the escaped-dollar mark. */
export const mathRemark = $remark("simplesaurusMaths", () => function (this: { data(): unknown }) {
  const data = this.data() as Record<string, unknown[] | undefined>;
  (data.micromarkExtensions ??= []).push(mathSyntax());
  (data.fromMarkdownExtensions ??= []).push(mathFromMarkdown());
  (data.toMarkdownExtensions ??= []).push({ handlers: { math: writeBlock, escapedDollar: writeEscaped } });
  return (tree: MdNode, file: { value?: unknown }) => {
    const source = typeof file.value === "string" ? file.value : null;
    if (source?.includes("$")) inlineToText(tree, source);
  };
});

/** Inline maths back to its text, and escaped dollars marked. */
function inlineToText(node: MdNode, source: string) {
  const kids = node.children;
  if (!kids) return;
  const out: MdNode[] = [];
  for (const k of kids) {
    const from = k.position?.start.offset;
    const to = k.position?.end.offset;
    if (k.type === "inlineMath" && from !== undefined && to !== undefined) out.push({ type: "text", value: source.slice(from, to) });
    else if (k.type === "text" && k.value?.includes("$") && from !== undefined && to !== undefined) out.push(...splitEscaped(k.value, source.slice(from, to)));
    else {
      inlineToText(k, source);
      out.push(k);
    }
  }
  node.children = out;
}

/** A text node's value cut where its source had `\$`: those dollar signs
 *  become escapedDollar nodes. The k-th dollar of the value is the k-th of
 *  the source (escapes and entities aside); when the counts differ (a `$`
 *  from `&#36;`), nothing is marked. */
function splitEscaped(value: string, raw: string): MdNode[] {
  const escaped: boolean[] = [];
  for (let i = raw.indexOf("$"); i >= 0; i = raw.indexOf("$", i + 1)) {
    let slashes = 0;
    while (raw[i - 1 - slashes] === "\\") slashes++;
    escaped.push(slashes % 2 === 1);
  }
  const dollars = [...value.matchAll(/\$/g)].map((m) => m.index!);
  if (dollars.length !== escaped.length || !escaped.some(Boolean)) return [{ type: "text", value }];
  const out: MdNode[] = [];
  let at = 0;
  dollars.forEach((i, k) => {
    if (!escaped[k]) return;
    if (i > at) out.push({ type: "text", value: value.slice(at, i) });
    out.push({ type: "escapedDollar", children: [{ type: "text", value: "$" }] });
    at = i + 1;
  });
  if (at < value.length) out.push({ type: "text", value: value.slice(at) });
  return out;
}

/** A block of maths: its text is the TeX. */
export const mathBlockSchema = $nodeSchema(MATH_BLOCK, () => ({
  content: "text*",
  group: "block",
  marks: "",
  code: true,
  defining: true,
  parseDOM: [{ tag: `div[data-type="${MATH_BLOCK}"]`, preserveWhitespace: "full" as const, priority: 70 }],
  toDOM: () => ["div", { "data-type": MATH_BLOCK, class: "math-block" }, ["pre", 0]],
  parseMarkdown: {
    match: (node) => node.type === "math",
    runner: (state, node, type) => {
      state.openNode(type);
      if (node.value) state.addText(node.value as string);
      state.closeNode();
    },
  },
  toMarkdown: {
    match: (node) => node.type.name === MATH_BLOCK,
    runner: (state, node) => {
      state.addNode("math", undefined, node.textContent);
    },
  },
}));

/** A dollar sign written `\$`. */
export const escapedDollarMark = $markSchema(ESCAPED_DOLLAR, () => ({
  inclusive: false,
  parseDOM: [{ tag: "span[data-escaped-dollar]" }],
  toDOM: () => ["span", { "data-escaped-dollar": "" }, 0],
  parseMarkdown: {
    match: (node) => node.type === "escapedDollar",
    runner: (state, node, type) => {
      state.openMark(type);
      state.next(node.children);
      state.closeMark(type);
    },
  },
  toMarkdown: {
    match: (mark) => mark.type.name === ESCAPED_DOLLAR,
    runner: (state, mark) => {
      state.withMark(mark, "escapedDollar");
    },
  },
}));

/** The document as it is to be written: dollar signs that would read as
 *  maths in the file, and aren't maths in the editor, get the
 *  escaped-dollar mark (format/maths.ts `dollarsToEscape`). */
export function withEscapedDollars(doc: PMNode): PMNode {
  const schema: Schema = doc.type.schema;
  const mark = schema.marks[ESCAPED_DOLLAR];
  if (!mark || !doc.textContent.includes("$")) return doc;
  const tr = new Transform(doc);
  doc.descendants((block, pos) => {
    if (!block.isTextblock) return true;
    if (block.type.spec.code || !block.textContent.includes("$")) return false;
    // The paragraph's text, as far as dollars go: escaped dollars and
    // anything not text are neither, and a hard break starts a line.
    const kids: { node: PMNode; at: number; from: number }[] = [];
    let flat = "";
    block.forEach((c, off) => {
      kids.push({ node: c, at: pos + 1 + off, from: flat.length });
      flat += c.isText ? (c.marks.some((m) => m.type === mark) ? "\u0001".repeat(c.text!.length) : c.text!) : c.type.name === "hardbreak" ? "\n" : "￼";
    });
    for (const { node, at, from } of kids) {
      if (!node.isText || !node.text!.includes("$") || node.marks.some((m) => m.type === mark || m.type.name === "inlineCode")) continue;
      const text = node.text!;
      for (const i of dollarsToEscape(text, flat.slice(from + text.length), from === 0 || flat[from - 1] === "\n")) tr.addMark(at + i, at + i + 1, mark.create());
    }
    return false;
  });
  return tr.doc;
}

export const maths: MilkdownPlugin[] = [mathRemark, mathBlockSchema, escapedDollarMark].flat();
