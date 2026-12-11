// Suggestions and notes ("review"), Google Docs style.
//
// In the editor they are marks:  suggest_add · suggest_del · note
// In the file they are HTML comments, invisible in every other viewer:
//
//   Valkey is <!--del-->probably <!--/del-->wire-compatible<!--add: with Redis 7.2-->.
//   <!--note: this section is too long-->This section repeats.<!--/note-->
//
// Another viewer therefore shows the document as it was before any
// suggestion: proposed additions hidden, proposed deletions still present.
//
// Two portability details:
//  - a line must not *start* with "<!--" (CommonMark would turn the whole
//    line into raw HTML and stop rendering its Markdown), so such markers are
//    preceded by an invisible U+200B;
//  - GitHub's parser rejects inline comments containing "--", so "--" in
//    note/suggestion text is written as "-&#45;" and restored on load.

import { WORDS, kindOfId } from "../numbered";
import { descend, markedText, perBlock } from "../per-block";
import { $markSchema } from "@milkdown/kit/utils";
import { codeBlockSchema } from "@milkdown/kit/preset/commonmark";
import { Fragment, type Mark, type Node as PMNode, type Schema } from "@milkdown/kit/prose/model";

export const ADD = "suggest_add";
export const DEL = "suggest_del";
export const NOTE = "note";
/** On a footnote reference: show it as "Smith (2024)" rather than "(Smith, 2024)". */
export const NARRATIVE = "cite_narrative";
/** Highlighter formatting (see highlight.ts); stored as <mark>…</mark>. */
export const HIGHLIGHT = "highlight";
/** On "Figure 2" in the text: a reference to the figure with this id,
 *  stored as a link to it, "[Figure 2](#id)" (see figures.ts). */
export const FIGREF = "figure_ref";
/** Every reference in a document, to a figure or to anything else numbered. */
export const figureRefs = markedText((m) => m.type.name === FIGREF);
const REVIEW = new Set([ADD, DEL, NOTE, NARRATIVE, HIGHLIGHT, FIGREF]);

const ignoreInMarkdown = (name: string) => ({
  parseMarkdown: { match: () => false, runner: () => {} },
  // Doing nothing makes Milkdown's own serializer emit the text unmarked.
  // Files are written by `toFileDoc` instead, which emits the comments.
  toMarkdown: { match: (m: Mark) => m.type.name === name, runner: () => {} },
});

export const addMark = $markSchema(ADD, () => ({
  // Not inclusive: typing at the end of a suggestion in Editing mode is
  // ordinary text. (Suggesting mode marks every insertion itself.)
  inclusive: false,
  parseDOM: [{ tag: "ins.suggest-add" }],
  toDOM: () => ["ins", { class: "suggest-add" }, 0],
  ...ignoreInMarkdown(ADD),
}));

export const delMark = $markSchema(DEL, () => ({
  inclusive: false,
  parseDOM: [{ tag: "del.suggest-del" }],
  toDOM: () => ["del", { class: "suggest-del" }, 0],
  ...ignoreInMarkdown(DEL),
}));

export const noteMark = $markSchema(NOTE, () => ({
  inclusive: false,
  attrs: { id: { default: "" }, text: { default: "" } },
  parseDOM: [{ tag: "span.note", getAttrs: (d) => ({ id: (d as HTMLElement).dataset.id, text: (d as HTMLElement).dataset.text }) }],
  toDOM: (m) => ["span", { class: "note", "data-id": m.attrs.id }, 0],
  ...ignoreInMarkdown(NOTE),
}));

export const narrativeMark = $markSchema(NARRATIVE, () => ({
  inclusive: false,
  parseDOM: [],
  toDOM: () => ["span", { class: "cite-narrative" }, 0],
  ...ignoreInMarkdown(NARRATIVE),
}));

export const figureRefMark = $markSchema(FIGREF, () => ({
  attrs: { id: { default: "" } },
  inclusive: false,
  parseDOM: [{ tag: "span.figure-ref", getAttrs: (d) => ({ id: (d as HTMLElement).dataset.figure ?? "" }) }],
  toDOM: (m) => ["span", { class: "figure-ref", "data-figure": m.attrs.id }, 0],
  ...ignoreInMarkdown(FIGREF),
}));

/** Code blocks take suggestions and notes too (and no other mark, as
 *  before). They are drawn there by review/code.ts: a code block is a
 *  CodeMirror editor, which shows its text and knows nothing of marks.
 *  (Milkdown's own code block wrote out its first piece of text only, which
 *  was all of it while no mark could split it.) */
export const codeWithReview = codeBlockSchema.extendSchema((prev) => (ctx) => {
  const spec = prev(ctx);
  return {
    ...spec,
    marks: `${ADD} ${DEL} ${NOTE}`,
    toMarkdown: {
      match: spec.toMarkdown.match,
      runner: (state, node) => void state.addNode("code", undefined, node.textContent, { lang: node.attrs.language }),
    },
  };
});

export const reviewSchema = [addMark, delMark, noteMark, narrativeMark, figureRefMark, codeWithReview].flat();

let counter = 0;
export const newNoteId = () => `n${Date.now().toString(36)}${(counter++).toString(36)}`;

import { NARRATIVE_MARKER, RE_ADD, RE_ANY, RE_NOTE, WJ, ZWSP, dec, enc, stripReview } from "./format";
export { dec, enc, stripReview };

// ---------------------------------------------------- doc <-> file shape

const withoutReview = (n: PMNode) => n.mark(n.marks.filter((m) => !REVIEW.has(m.type.name)));

export function mapTextblocks(doc: PMNode, f: (block: PMNode) => PMNode[] | null): PMNode {
  const walk = (node: PMNode): PMNode => {
    if (node.isTextblock) {
      const content = f(node);
      return content ? node.copy(Fragment.fromArray(content)) : node;
    }
    if (node.isLeaf || node.childCount === 0) return node;
    const kids: PMNode[] = [];
    let changed = false;
    node.forEach((c) => {
      const w = walk(c);
      if (w !== c) changed = true;
      kids.push(w);
    });
    return changed ? node.copy(Fragment.fromArray(kids)) : node;
  };
  return walk(doc);
}

/** Markdown for a run of added text. Markdown parsers drop leading
 *  whitespace and serializers escape it, so the run's outer spaces are kept
 *  out of the Markdown and written literally around it. */
function addedMarkdown(run: PMNode[], schema: Schema, inlineMd: (nodes: PMNode[]) => string): string {
  const nodes = [...run];
  let lead = "";
  let trail = "";
  const first = nodes[0];
  if (first?.isText) {
    lead = /^\s*/.exec(first.text!)![0];
    const rest = first.text!.slice(lead.length);
    nodes.splice(0, 1, ...(rest ? [schema.text(rest, first.marks)] : []));
  }
  const last = nodes[nodes.length - 1];
  if (last?.isText) {
    trail = /\s*$/.exec(last.text!)![0];
    const rest = last.text!.slice(0, last.text!.length - trail.length);
    nodes.splice(nodes.length - 1, 1, ...(rest ? [schema.text(rest, last.marks)] : []));
  }
  return lead + (nodes.length ? inlineMd(nodes) : "") + trail;
}

const has = (n: PMNode, name: string) => n.marks.some((m) => m.type.name === name);

/** A code block's text with its review marks as markers in the text, each
 *  with U+2060 before it (format.ts): what `codeFromFile` reads back. */
function codeToFile(block: PMNode): string {
  const kids: PMNode[] = [];
  block.forEach((c) => kids.push(c));
  let text = "";
  let openNote: string | null = null;
  let openDel = false;
  const marker = (value: string) => (text += WJ + value);
  const closeDel = () => {
    if (openDel) marker("<!--/del-->");
    openDel = false;
  };
  for (let i = 0; i < kids.length; i++) {
    const c = kids[i]!;
    const note = c.marks.find((m) => m.type.name === NOTE) ?? null;
    const noteId = note ? (note.attrs.id as string) : null;
    if (noteId !== openNote) {
      closeDel();
      if (openNote) marker("<!--/note-->");
      if (note) marker(`<!--note: ${enc(note.attrs.text as string)}-->`);
      openNote = noteId;
    }
    if (has(c, ADD)) {
      // The whole run of added text (in the same note) is one marker.
      let run = "";
      for (; i < kids.length && has(kids[i]!, ADD) && (kids[i]!.marks.find((m) => m.type.name === NOTE)?.attrs.id ?? null) === openNote; i++) run += kids[i]!.text ?? "";
      i--;
      closeDel();
      marker(`<!--add: ${enc(run, true)}-->`);
      continue;
    }
    if (has(c, DEL) !== openDel) {
      marker(openDel ? "<!--/del-->" : "<!--del-->");
      openDel = !openDel;
    }
    text += c.text ?? "";
  }
  closeDel();
  if (openNote) marker("<!--/note-->");
  return text;
}

const CODE_MARKER = new RegExp(`${WJ}<!--(add: ?[\\s\\S]*?|del|/del|note: ?[\\s\\S]*?|/note)-->`, "g");

/** The reverse: a code block's text with markers in it, as marked text.
 *  Null when it holds none. */
function codeFromFile(text: string, schema: Schema): PMNode[] | null {
  if (!text.includes(`${WJ}<!--`)) return null;
  const out: PMNode[] = [];
  let del = false;
  let note: Mark | null = null;
  let at = 0;
  let any = false;
  const push = (s: string, add = false) => {
    if (!s) return;
    const marks = [...(add ? [schema.marks[ADD]!.create()] : del ? [schema.marks[DEL]!.create()] : []), ...(note ? [note] : [])];
    out.push(schema.text(s, marks.reduce<readonly Mark[]>((acc, mk) => mk.addToSet(acc), [])));
  };
  for (const m of text.matchAll(CODE_MARKER)) {
    any = true;
    push(text.slice(at, m.index));
    at = m.index! + m[0].length;
    const v = m[1]!;
    if (v === "del") del = true;
    else if (v === "/del") del = false;
    else if (v === "/note") note = null;
    else if (v.startsWith("add:")) push(dec(v.replace(/^add: ?/, "")), true);
    else note = schema.marks[NOTE]!.create({ id: newNoteId(), text: dec(v.replace(/^note: ?/, "")) });
  }
  if (!any) return null;
  push(text.slice(at));
  return out;
}

/** A copy of `doc` with review marks turned into comment markers, ready for
 *  Milkdown's serializer. `inlineMd` serializes inline nodes to Markdown. */
export function toFileDoc(doc: PMNode, schema: Schema, inlineMd: (nodes: PMNode[]) => string): PMNode {
  const html = (value: string) => schema.nodes.html.create({ value });
  return mapTextblocks(doc, (block) => {
    let any = false;
    block.forEach((c) => (any ||= c.marks.some((m) => REVIEW.has(m.type.name))));
    if (!any) return null;
    if (block.type.spec.code) {
      const text = codeToFile(block);
      return text ? [schema.text(text)] : [];
    }
    let openMark = false;
    const setHighlight = (on: boolean) => {
      if (on !== openMark) out.push(html(on ? "<mark>" : "</mark>"));
      openMark = on;
    };

    const out: PMNode[] = [];
    const marker = (value: string) => {
      const last = out[out.length - 1];
      if (!last || last.type.name === "hard_break") out.push(schema.text(ZWSP));
      out.push(html(value));
    };
    let openNote: string | null = null;
    let openDel = false;
    const kids: PMNode[] = [];
    block.forEach((c) => kids.push(c));

    for (let i = 0; i < kids.length; i++) {
      const c = kids[i];
      const note = c.marks.find((m) => m.type.name === NOTE) ?? null;
      const isDel = c.marks.some((m) => m.type.name === DEL);
      const isAdd = c.marks.some((m) => m.type.name === ADD);
      const noteId = note ? (note.attrs.id as string) : null;
      if (noteId !== openNote) {
        setHighlight(false);
        if (openDel) marker("<!--/del-->"), (openDel = false);
        if (openNote) marker("<!--/note-->");
        if (note) marker(`<!--note: ${enc(note.attrs.text as string)}-->`);
        openNote = noteId;
      }
      if (isAdd) {
        // Gather the whole run of added text (same note) into one comment.
        const run: PMNode[] = [];
        while (i < kids.length && kids[i].marks.some((m) => m.type.name === ADD)) {
          const k = kids[i];
          const kNote = k.marks.find((m) => m.type.name === NOTE);
          if ((kNote ? kNote.attrs.id : null) !== openNote) break;
          run.push(withoutReview(k));
          i++;
        }
        i--;
        setHighlight(false);
        if (openDel) marker("<!--/del-->"), (openDel = false);
        marker(`<!--add: ${enc(addedMarkdown(run, schema, inlineMd))}-->`);
        continue;
      }
      if (isDel !== openDel) {
        setHighlight(false);
        marker(isDel ? "<!--del-->" : "<!--/del-->");
        openDel = isDel;
      }
      setHighlight(c.marks.some((m) => m.type.name === HIGHLIGHT));
      // A reference to a figure is written as a link to it.
      const ref = c.marks.find((m) => m.type.name === FIGREF);
      const plain = withoutReview(c);
      out.push(ref && schema.marks.link ? plain.mark(schema.marks.link.create({ href: `#${ref.attrs.id}` }).addToSet(plain.marks)) : plain);
      if (c.marks.some((m) => m.type.name === NARRATIVE)) out.push(html(NARRATIVE_MARKER));
    }
    setHighlight(false);
    if (openDel) marker("<!--/del-->");
    if (openNote) marker("<!--/note-->");
    return out;
  });
}

/** "Figure 2" linked to "#id": a reference to a figure in the file. */
function figureLink(c: PMNode): { id: string; mark: Mark } | null {
  if (!c.isText) return null;
  // "[Table 2](#tbl-x)", "[Lemma 1](#thm-x)": the same, for the other
  // numbered kinds (numbered.ts), told by the id's start.
  const word = /^([A-Z][a-z]+)\s+(?:\d+|\?)$/.exec(c.text!)?.[1];
  if (!word) return null;
  const mark = c.marks.find((m) => m.type.name === "link" && /^#[a-z0-9-]+$/.test(String(m.attrs.href)));
  if (!mark) return null;
  const id = String(mark.attrs.href).slice(1);
  const kind = kindOfId(id);
  return (word === "Figure" ? !kind : !!kind && (WORDS as readonly string[]).includes(word)) ? { id, mark } : null;
}

/** The reverse of `toFileDoc`: turn comment markers back into marks.
 *  Returns null when the document has no review markup. */
export function fromFileDoc(doc: PMNode, schema: Schema, parseInline: (md: string) => PMNode[]): PMNode | null {
  let changed = false;
  const result = mapTextblocks(doc, (block) => {
    if (block.type.spec.code) {
      const code = codeFromFile(block.textContent, schema);
      if (code) changed = true;
      return code;
    }
    let kids: PMNode[] = [];
    block.forEach((c) => kids.push(c));
    // A line that began with a marker (written by hand, without the U+200B)
    // was parsed as one raw HTML node: re-parse it as inline Markdown.
    if (kids.length === 1 && kids[0].type.name === "html") {
      const v = kids[0].attrs.value as string;
      if (RE_ANY.test(v) && !RE_ADD.test(v) && !RE_NOTE.test(v) && !/^<!--\/?(del|note)-->$/.test(v)) {
        kids = parseInline(ZWSP + v);
      }
    }
    if (!kids.some((c) => (c.type.name === "html" && (RE_ANY.test(c.attrs.value) || /^<\/?mark>$/i.test(c.attrs.value.trim()))) || figureLink(c))) return null;
    changed = true;

    const out: PMNode[] = [];
    let del = false;
    let highlight = false;
    let note: Mark | null = null;
    const stripZwsp = () => {
      const last = out[out.length - 1];
      if (last?.isText && last.text!.endsWith(ZWSP)) {
        out.pop();
        const t = last.text!.slice(0, -1);
        if (t) out.push(schema.text(t, last.marks));
      }
    };
    const extra = () => [
      ...(del ? [schema.marks[DEL].create()] : []),
      ...(note ? [note] : []),
      ...(highlight && schema.marks[HIGHLIGHT] ? [schema.marks[HIGHLIGHT].create()] : []),
    ];
    for (const c of kids) {
      if (c.type.name === "html") {
        const v = (c.attrs.value as string).trim();
        let m: RegExpExecArray | null;
        if ((m = RE_ADD.exec(v))) {
          stripZwsp();
          const text = dec(m[1]);
          const lead = /^\s*/.exec(text)![0];
          const trail = text.length > lead.length ? /\s*$/.exec(text)![0] : "";
          const inner = [
            ...(lead ? [schema.text(lead)] : []),
            ...parseInline(text.slice(lead.length, text.length - trail.length)),
            ...(trail ? [schema.text(trail)] : []),
          ];
          for (const n of inner) {
            out.push(n.mark([...n.marks, schema.marks[ADD].create(), ...(note ? [note] : [])].reduce<readonly Mark[]>((acc, mk) => mk.addToSet(acc), [])));
          }
          continue;
        }
        if ((m = RE_NOTE.exec(v))) {
          stripZwsp();
          note = schema.marks[NOTE].create({ id: newNoteId(), text: dec(m[1]) });
          continue;
        }
        if (v === "<!--/note-->") { stripZwsp(); note = null; continue; }
        if (/^<mark>$/i.test(v) && schema.marks[HIGHLIGHT]) { highlight = true; continue; }
        if (/^<\/mark>$/i.test(v) && schema.marks[HIGHLIGHT]) { highlight = false; continue; }
        const fig = /^<!--fig:\s*([a-z0-9-]+)\s*-->$/.exec(v);
        if (fig && schema.marks[FIGREF]) {
          // The reference is the "Figure N" just before the marker.
          const last = out[out.length - 1];
          const m2 = last?.isText ? /Figure\s+(?:\d+|\?)$/.exec(last.text!) : null;
          if (m2) {
            out.pop();
            const head = last.text!.slice(0, m2.index);
            if (head) out.push(schema.text(head, last.marks));
            out.push(schema.text(m2[0], schema.marks[FIGREF].create({ id: fig[1] }).addToSet(last.marks)));
          }
          continue;
        }
        if (v === NARRATIVE_MARKER) {
          const last = out[out.length - 1];
          if (last?.type.name === "footnote_reference") out[out.length - 1] = last.mark(schema.marks[NARRATIVE].create().addToSet(last.marks));
          continue;
        }
        if (v === "<!--del-->") { stripZwsp(); del = true; continue; }
        if (v === "<!--/del-->") { stripZwsp(); del = false; continue; }
      }
      // "[Figure 2](#id)": the link becomes the reference.
      const link = figureLink(c);
      const marks = link && schema.marks[FIGREF] ? schema.marks[FIGREF].create({ id: link.id }).addToSet(link.mark.removeFromSet(c.marks)) : c.marks;
      out.push(c.mark(extra().reduce((acc, mk) => mk.addToSet(acc), marks)));
    }
    return out;
  });
  return changed ? result : null;
}

// ------------------------------------------------------------ word lookup

/** The word around `offset` in a paragraph, as [start, end) offsets.
 *  Struck-out (suggested-deletion) text and atoms count as separators, so a
 *  word never runs into a neighbouring suggested deletion. */
export function wordAt(block: PMNode, offset: number): [number, number] | null {
  let text = "";
  block.forEach((c) => {
    const struck = c.marks.some((m) => m.type.name === DEL);
    text += c.isText && !struck ? c.text! : " ".repeat(c.nodeSize);
  });
  const w = /[\p{L}\p{N}_'-]/u;
  let a = offset;
  let b = offset;
  while (a > 0 && w.test(text[a - 1])) a--;
  while (b < text.length && w.test(text[b])) b++;
  return a === b ? null : [a, b];
}

// --------------------------------------------------------------- items

export type Item =
  | { kind: "note"; id: string; text: string; from: number; to: number; quote: string }
  | { kind: "suggestion"; from: number; to: number; added: string; deleted: string; ranges: { type: "add" | "del"; from: number; to: number }[] };

type Note = Extract<Item, { kind: "note" }>;
type Suggestion = Extract<Item, { kind: "suggestion" }>;

const shiftItem = (i: Item, by: number): Item =>
  i.kind === "note"
    ? { ...i, from: i.from + by, to: i.to + by }
    : { ...i, from: i.from + by, to: i.to + by, ranges: i.ranges.map((r) => ({ ...r, from: r.from + by, to: r.to + by })) };

/** Notes (one piece per textblock they touch) and suggestions, per block. */
const itemPieces = perBlock<Item>((top, at, out) =>
  descend(top, at, (block, blockPos) => {
    if (!block.isTextblock) return true;
    interface Run { type: "add" | "del"; from: number; to: number; text: string }
    let run: Run | null = null as Run | null;
    const runs: Run[] = [];
    let note: Note | null = null;
    block.forEach((c, offset) => {
      const pos = blockPos + 1 + offset;
      const mark = c.marks.find((m) => m.type.name === NOTE);
      const open = note as Note | null;
      if (mark && open && open.id === mark.attrs.id) {
        open.to = pos + c.nodeSize;
        open.quote += c.textContent;
      } else if (mark) {
        note = { kind: "note", id: mark.attrs.id, text: mark.attrs.text, from: pos, to: pos + c.nodeSize, quote: c.textContent };
        out.push(note);
      }
      const type = c.marks.some((m) => m.type.name === ADD) ? "add" : c.marks.some((m) => m.type.name === DEL) ? "del" : null;
      if (type && run && run.type === type && run.to === pos) {
        run.to = pos + c.nodeSize;
        run.text += c.textContent || "·";
      } else if (type) {
        run = { type, from: pos, to: pos + c.nodeSize, text: c.textContent || "·" };
        runs.push(run);
      } else run = null;
    });
    // A deletion directly followed by an addition is one "replace".
    for (let i = 0; i < runs.length; i++) {
      const a = runs[i];
      const b = runs[i + 1];
      if (b && a.to === b.from && a.type !== b.type) {
        const [d, ad] = a.type === "del" ? [a, b] : [b, a];
        out.push({ kind: "suggestion", from: a.from, to: b.to, added: ad.text, deleted: d.text, ranges: [a, b] });
        i++;
      } else {
        out.push({ kind: "suggestion", from: a.from, to: a.to, added: a.type === "add" ? a.text : "", deleted: a.type === "del" ? a.text : "", ranges: [a] });
      }
    }
    return false;
  }), shiftItem);

const itemsCache = new WeakMap<PMNode, Item[]>();

/** Everything the margin shows, in document order. */
export function collectItems(doc: PMNode): Item[] {
  const hit = itemsCache.get(doc);
  if (hit) return hit;
  const notes = new Map<string, Note>();
  const suggestions: Suggestion[] = [];
  for (const i of itemPieces(doc)) {
    if (i.kind === "suggestion") suggestions.push(i);
    else {
      // A note across several blocks: one item from its start to its end.
      const n = notes.get(i.id);
      if (n) notes.set(i.id, { ...n, to: i.to, quote: n.quote + i.quote });
      else notes.set(i.id, i);
    }
  }
  const items = [...notes.values(), ...suggestions].sort((x, y) => x.from - y.from);
  itemsCache.set(doc, items);
  return items;
}
