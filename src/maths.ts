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
//
// Shown as Obsidian shows it: maths is drawn (KaTeX, loaded only once a
// document has maths: maths-render.ts) until the cursor touches it, then
// its source shows for editing, and is drawn again when the cursor leaves.
// A block shows its source with the drawing under it while the cursor is
// in it. Clicking maths, or arrowing into it, puts the cursor in it. Maths
// KaTeX can't read shows its source, underlined, with the reason on hover.

import { $markSchema, $nodeSchema, $prose, $remark } from "@milkdown/kit/utils";
import type { MilkdownPlugin } from "@milkdown/kit/ctx";
import type { Node as PMNode, Schema } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, Selection, TextSelection, type Command, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Transform } from "@milkdown/kit/prose/transform";
import { Decoration, DecorationSet, type EditorView, type NodeView } from "@milkdown/kit/prose/view";
import { keymap } from "@milkdown/kit/prose/keymap";
import { mathFromMarkdown } from "mdast-util-math";
import type { Options as StringifyOptions } from "remark-stringify";
import { dollarsToEscape, mathSpans, mathSyntax, type MathSpan } from "./format/maths";
import { katexReady, loadKatex, renderTex } from "./maths-render";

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

// ------------------------------------------------------------- the editor

const viewKey = new PluginKey<MathsState>("maths-view");
interface MathsState {
  decos: DecorationSet;
  /** The document has maths (so KaTeX is needed). */
  found: boolean;
}

/** Drawn maths, or its source when KaTeX can't read it. */
function drawn(tex: string, display: boolean, el: HTMLElement, source: string) {
  const r = renderTex(tex, display);
  if (r.html !== undefined) {
    el.classList.remove("math-error");
    el.removeAttribute("title");
    el.innerHTML = r.html;
  } else {
    el.classList.add("math-error");
    el.title = `Can't show this maths: ${r.error}`;
    el.textContent = source;
  }
}

/** The maths in a textblock's text: offsets in its content. Code isn't
 *  maths, and maths doesn't run across formatting. */
export function blockMaths(block: PMNode): (MathSpan & { source: string })[] {
  const out: (MathSpan & { source: string })[] = [];
  if (block.type.spec.code) return out;
  block.forEach((c, off) => {
    if (!c.isText || !c.text!.includes("$") || c.marks.some((m) => m.type.name === "inlineCode")) return;
    for (const m of mathSpans(c.text!)) out.push({ ...m, from: off + m.from, to: off + m.to, source: c.text!.slice(m.from, m.to) });
  });
  return out;
}

/** The decorations of one textblock (at `pos`) for maths: drawn where the
 *  selection isn't, source where it is (or before KaTeX has loaded). */
function blockDecos(block: PMNode, pos: number, sel: Selection, out: Decoration[]): boolean {
  if (block.type.name === MATH_BLOCK) {
    if (sel.from > pos && sel.to < pos + block.nodeSize) out.push(Decoration.node(pos, pos + block.nodeSize, { class: "math-editing" }));
    return true;
  }
  const ready = katexReady();
  const spans = blockMaths(block);
  for (const m of spans) {
    const from = pos + 1 + m.from;
    const to = pos + 1 + m.to;
    const active = sel.from <= to && sel.to >= from;
    if (!ready || active) {
      out.push(Decoration.inline(from, to, { class: active ? "math-source math-editing" : "math-source" }));
      continue;
    }
    const n = m.display ? 2 : 1;
    out.push(
      Decoration.inline(from, to, { class: "math-hidden" }),
      Decoration.widget(
        from,
        () => {
          const el = document.createElement("span");
          el.className = m.display ? "math-render math-display" : "math-render";
          el.contentEditable = "false";
          el.dataset.len = String(to - from);
          el.dataset.n = String(n);
          drawn(m.tex, m.display, el, m.source);
          return el;
        },
        { key: `math:${m.source}`, side: -1, marks: [], ignoreSelection: true, math: true },
      ),
    );
  }
  return spans.length > 0;
}

function allDecos(doc: PMNode, sel: Selection): MathsState {
  const out: Decoration[] = [];
  let found = false;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (node.type.name === MATH_BLOCK || node.textContent.includes("$")) found = blockDecos(node, pos, sel, out) || found;
    return false;
  });
  return { decos: DecorationSet.create(doc, out), found };
}

/** The decorations after a transaction: the blocks it changed, and those
 *  the selection left or entered, are done again. */
function nextDecos(tr: Transaction, prev: MathsState, oldState: EditorState, state: EditorState): MathsState {
  if (tr.getMeta(viewKey) === "ready") return allDecos(state.doc, state.selection);
  if (!tr.docChanged && state.selection.eq(oldState.selection)) return prev;
  const doc = state.doc;
  let decos = prev.decos.map(tr.mapping, doc);
  let found = prev.found;
  const ranges: [number, number][] = [];
  if (tr.docChanged)
    tr.mapping.maps.forEach((map, i) => {
      const rest = tr.mapping.slice(i + 1);
      map.forEach((_a, _b, from, to) => ranges.push([rest.map(from, -1), rest.map(to, 1)]));
    });
  const old = oldState.selection;
  ranges.push([tr.mapping.map(old.from), tr.mapping.map(old.to)], [state.selection.from, state.selection.to]);
  const done = new Set<number>();
  for (const [a, b] of ranges) {
    const from = Math.max(0, Math.min(a, b, doc.content.size));
    const to = Math.min(doc.content.size, Math.max(a, b));
    doc.nodesBetween(from, to, (node, pos) => {
      if (!node.isTextblock) return true;
      if (done.has(pos)) return false;
      done.add(pos);
      const stale = decos.find(pos, pos + node.nodeSize);
      if (!stale.length && node.type.name !== MATH_BLOCK && !node.textContent.includes("$")) return false;
      const fresh: Decoration[] = [];
      found = blockDecos(node, pos, state.selection, fresh) || found;
      decos = decos.remove(stale).add(doc, fresh);
      return false;
    });
  }
  return { decos, found };
}

/** A block of maths: its source (the editable text) shows while the cursor
 *  is in it, the drawing always (decoration "math-editing"). */
class MathBlockView implements NodeView {
  dom: HTMLElement;
  contentDOM: HTMLElement;
  private render: HTMLElement;
  constructor(
    private node: PMNode,
    view: EditorView,
    getPos: () => number | undefined,
  ) {
    this.dom = document.createElement("div");
    this.dom.className = "math-block";
    this.dom.dataset.type = MATH_BLOCK;
    this.contentDOM = document.createElement("div");
    this.contentDOM.className = "math-block-source";
    this.contentDOM.spellcheck = false;
    this.render = document.createElement("div");
    this.render.className = "math-block-render";
    this.render.contentEditable = "false";
    // A click on the drawing edits the source, the cursor at its end.
    this.render.addEventListener("mousedown", (e) => {
      const pos = getPos();
      if (pos === undefined || !view.editable) return;
      e.preventDefault();
      view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + 1 + this.node.content.size)));
      view.focus();
    });
    this.dom.append(this.contentDOM, this.render);
    this.draw();
    if (!katexReady()) void loadKatex().then(() => this.draw());
  }
  private draw() {
    const tex = this.node.textContent;
    this.render.classList.toggle("math-empty", !tex.trim());
    if (!tex.trim()) this.render.textContent = "Empty maths block";
    else if (!katexReady()) {
      this.render.classList.add("math-error");
      this.render.textContent = tex;
    } else drawn(tex, true, this.render, `$$\n${tex}\n$$`);
  }
  update(node: PMNode) {
    if (node.type !== this.node.type) return false;
    const changed = node.textContent !== this.node.textContent;
    this.node = node;
    if (changed) this.draw();
    return true;
  }
  ignoreMutation(m: MutationRecord | { type: "selection"; target: Node }) {
    return !this.contentDOM.contains(m.target);
  }
  stopEvent(e: Event) {
    return this.render.contains(e.target as Node);
  }
}

const inMathBlock = (state: EditorState) => state.selection.$head.parent.type.name === MATH_BLOCK && state.selection.$anchor.parent === state.selection.$head.parent;

/** A maths block in place of an empty paragraph, or after the block the
 *  cursor is in; the cursor in it. */
export function insertMathBlock(view: EditorView) {
  const { state } = view;
  const type = state.schema.nodes[MATH_BLOCK];
  const $h = state.selection.$head;
  const empty = $h.parent.type.name === "paragraph" && $h.parent.content.size === 0;
  const tr = state.tr;
  let at: number;
  if (empty) {
    at = $h.before();
    tr.replaceWith(at, $h.after(), type.create());
  } else {
    at = $h.depth > 0 ? $h.after(1) : state.selection.to;
    tr.insert(at, type.create());
  }
  tr.setSelection(TextSelection.create(tr.doc, at + 1)).scrollIntoView();
  view.dispatch(tr);
  view.focus();
}

/** Out of a maths block, to the start of what follows it (a new paragraph
 *  when nothing does). */
const leaveBlock: Command = (state, dispatch) => {
  if (!inMathBlock(state)) return false;
  const after = state.selection.$head.after();
  const tr = state.tr;
  const next = tr.doc.resolve(after).nodeAfter;
  if (!next || !next.isTextblock) tr.insert(after, state.schema.nodes.paragraph.create());
  tr.setSelection(Selection.near(tr.doc.resolve(after + 1)));
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** Arrowing out of a block into a maths block puts the cursor in it (its
 *  source is hidden until then, so the browser would step over it). */
const arrowInto =
  (dir: 1 | -1, side: "up" | "down" | "left" | "right"): Command =>
  (state, dispatch, view) => {
    const sel = state.selection;
    if (!(sel instanceof TextSelection) || !sel.empty || !view) return false;
    const $h = sel.$head;
    if ($h.parent.type.name === MATH_BLOCK || !view.endOfTextblock(side)) return false;
    const edge = dir > 0 ? $h.after() : $h.before();
    const next = Selection.findFrom(state.doc.resolve(edge), dir, true);
    if (!next || next.$head.parent.type.name !== MATH_BLOCK) return false;
    // Only into the very next block (not past a table, say).
    if (Math.abs((dir > 0 ? next.$head.before() : next.$head.after()) - edge) > 0) return false;
    dispatch?.(state.tr.setSelection(next).scrollIntoView());
    return true;
  };

/** ← and → by one place in a paragraph with maths: the browser would step
 *  over hidden source before the editor has seen the cursor arrive next to
 *  it and shown it. (Not in right-to-left text, nor into the middle of a
 *  character made of two.) */
const stepNearMaths =
  (dir: 1 | -1): Command =>
  (state, dispatch, view) => {
    if (arrowInto(dir, dir > 0 ? "right" : "left")(state, dispatch, view)) return true;
    const sel = state.selection;
    if (!(sel instanceof TextSelection) || !sel.empty) return false;
    const $h = sel.$head;
    const target = $h.parentOffset + dir;
    if (target < 0 || target > $h.parent.content.size || !$h.parent.textContent.includes("$")) return false;
    if (/[\u0590-\u08FF]/.test($h.parent.textContent) || !blockMaths($h.parent).length) return false;
    if (/[\uD800-\uDFFF]/.test($h.parent.textBetween(Math.min(target, $h.parentOffset), Math.max(target, $h.parentOffset), "", "x"))) return false;
    dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, $h.pos + dir)).scrollIntoView());
    return true;
  };

const mathKeys = keymap({
  // `$$` then Enter on a line of its own: a maths block.
  Enter: (state, dispatch) => {
    const $h = state.selection.$head;
    if (inMathBlock(state)) {
      dispatch?.(state.tr.insertText("\n").scrollIntoView());
      return true;
    }
    if (!state.selection.empty || $h.parent.type.name !== "paragraph" || $h.parent.textContent.trim() !== "$$" || $h.parentOffset !== $h.parent.content.size) return false;
    const tr = state.tr.replaceWith($h.before(), $h.after(), state.schema.nodes[MATH_BLOCK].create());
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, $h.before() + 1)).scrollIntoView());
    return true;
  },
  "Shift-Enter": (state, dispatch) => {
    if (!inMathBlock(state)) return false;
    dispatch?.(state.tr.insertText("\n").scrollIntoView());
    return true;
  },
  "Mod-Enter": leaveBlock,
  Escape: leaveBlock,
  ArrowDown: arrowInto(1, "down"),
  ArrowRight: stepNearMaths(1),
  ArrowUp: arrowInto(-1, "up"),
  ArrowLeft: stepNearMaths(-1),
  Backspace: (state, dispatch) => {
    const sel = state.selection;
    if (!sel.empty) return false;
    const $h = sel.$head;
    if ($h.parentOffset !== 0 || !$h.parent.isTextblock) return false;
    // An empty maths block becomes a paragraph.
    if ($h.parent.type.name === MATH_BLOCK) {
      if ($h.parent.content.size) return false;
      const tr = state.tr.setBlockType($h.before(), $h.after(), state.schema.nodes.paragraph);
      dispatch?.(tr);
      return true;
    }
    // Just after a maths block: into it (an empty paragraph goes), rather
    // than joining this text onto the maths.
    const before = state.doc.resolve($h.before()).nodeBefore;
    if (before?.type.name !== MATH_BLOCK) return false;
    const end = $h.before() - 1;
    const tr = state.tr;
    if (!$h.parent.content.size) tr.delete($h.before(), $h.after());
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, end)).scrollIntoView());
    return true;
  },
});

/** Drawing maths, the blocks' view, clicks on drawn maths. */
const mathView = $prose(
  () =>
    new Plugin<MathsState>({
      key: viewKey,
      state: {
        init: (_, state) => allDecos(state.doc, state.selection),
        apply: (tr, prev, oldState, state) => nextDecos(tr, prev, oldState, state),
      },
      props: {
        decorations: (state) => viewKey.getState(state)?.decos,
        nodeViews: { [MATH_BLOCK]: (node, view, getPos) => new MathBlockView(node, view, getPos) },
        handleDOMEvents: {
          // A click on drawn maths puts the cursor in its source, before
          // the closing dollar.
          mousedown(view, e) {
            const el = (e.target as Element | null)?.closest?.<HTMLElement>(".math-render[data-len]");
            if (!el || !view.editable || e.button !== 0) return false;
            const from = view.posAtDOM(el, 0);
            const to = from + Number(el.dataset.len) - Number(el.dataset.n);
            if (to > view.state.doc.content.size) return false;
            e.preventDefault();
            view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to)));
            view.focus();
            return true;
          },
        },
      },
      // KaTeX loads once there's maths to draw, then everything is drawn.
      view: (view) => {
        let asked = false;
        const ask = () => {
          if (asked || katexReady() || !viewKey.getState(view.state)?.found) return;
          asked = true;
          void loadKatex().then(() => {
            if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(viewKey, "ready").setMeta("addToHistory", false));
          });
        };
        ask();
        return { update: ask };
      },
    }),
);

export const maths: MilkdownPlugin[] = [mathRemark, mathBlockSchema, escapedDollarMark, $prose(() => mathKeys), mathView].flat();
