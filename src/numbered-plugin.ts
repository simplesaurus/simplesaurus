// Numbered tables, equations and theorem-like paragraphs in the editor
// (format: numbered.ts), as figure-plugin.ts does figures. Each one's
// hidden line (at the end of the document) is tied to it by a hash of its
// words; the tie is kept as it is typed, something labelled with no line
// is given one, and a line whose thing is deleted goes with it. As the
// document changes everything is renumbered in order, with every reference
// (the figure_ref mark, which holds the id) kept in step. A reference to
// something that's gone reads "Table ?".

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model";
import { ADD, FIGREF } from "./review/model";
import { tieFigures } from "./figures";
import { KINDS, TAG, THEOREM_WORDS, entryLine, keyOf, kindOfId, numberedId, parseEntry, texKey, type Entry, type Kind } from "./numbered";
import { MATH_BLOCK } from "./maths";
import { isRemote } from "./collab";
import { markInternal } from "./meta-blocks";
import { partlyOpen } from "./open-in-pieces";

export interface NumberedInDoc {
  kind: Kind;
  word: string;
  id: string;
  number: number;
  /** Its top-level node, and its hidden line's. */
  pos: number;
  entryPos: number;
  /** Its words, for menus. */
  text: string;
}

const TABLE = /^Table (\d+|\?)\./;
const THEOREM = new RegExp(`^(${THEOREM_WORDS.join("|")}) (\\d+|\\?)( \\([^)]*\\))?\\.`);

interface Label { kind: Kind; word: string; key: string; text: string; written: string; numberFrom: number; numberTo: number }

/** A paragraph's text after its label, as the file's reader sees it:
 *  suggested insertions and references left out. */
function wordsAfter(para: PMNode, skip: number): string {
  let out = "";
  let at = 0;
  para.forEach((c) => {
    if (c.isText && !c.marks.some((m) => m.type.name === ADD || m.type.name === FIGREF)) out += c.text!.slice(Math.max(0, skip - at));
    at += c.nodeSize;
  });
  return out;
}

/** What a top-level node is labelled as, if anything. Offsets are inside
 *  the node (0: its first character). Remembered per node. */
const labelCache = new WeakMap<PMNode, Label | null>();
function labelOf(node: PMNode): Label | null {
  let l = labelCache.get(node);
  if (l !== undefined) return l;
  l = null;
  const first = node.firstChild;
  if (node.type.name === "paragraph" && first?.isText) {
    const has = (mark: string) => first.marks.some((m) => m.type.name === mark);
    let m = has("emphasis") ? TABLE.exec(first.text!) : null;
    if (m) {
      const text = wordsAfter(node, m[0].length).trim();
      l = { kind: "table", word: "Table", key: keyOf(text), text, written: m[1], numberFrom: 6, numberTo: 6 + m[1].length };
    } else if (has("strong") && (m = THEOREM.exec(first.text!))) {
      const name = (m[3] ?? "").trim().replace(/^\(|\)$/g, "");
      const body = wordsAfter(node, m[0].length);
      const from = m[1].length + 1;
      l = { kind: "theorem", word: m[1], key: keyOf(name + body), text: name || body.trim().slice(0, 70), written: m[2], numberFrom: from, numberTo: from + m[2].length };
    }
  } else if (node.type.name === MATH_BLOCK) {
    const tex = node.textContent;
    const tag = TAG.exec(tex);
    if (tag) {
      const from = tag.index + tag[0].indexOf(tag[1], 5);
      l = { kind: "equation", word: "Equation", key: texKey(tex), text: tex.replace(TAG, "").replace(/\s+/g, " ").trim().slice(0, 70), written: tag[1], numberFrom: from, numberTo: from + tag[1].length };
    }
  }
  labelCache.set(node, l);
  return l;
}

const entryCache = new WeakMap<PMNode, Entry | null>();
function entryOf(node: PMNode): Entry | null {
  let e = entryCache.get(node);
  if (e === undefined) {
    const html = node.type.name === "html" ? node : node.type.name === "paragraph" && node.childCount === 1 && node.firstChild!.type.name === "html" ? node.firstChild! : null;
    e = html ? parseEntry(String(html.attrs.value)) : null;
    entryCache.set(node, e);
  }
  return e;
}

interface Scan {
  items: (NumberedInDoc & { label: Label; entry: Entry })[];
  loose: { pos: number; label: Label }[];
  orphans: { pos: number; size: number; entry: Entry }[];
  ids: string[];
}
const docCache = new WeakMap<PMNode, Scan>();

function scan(doc: PMNode): Scan {
  const hit = docCache.get(doc);
  if (hit) return hit;
  const labels: { pos: number; label: Label }[] = [];
  const entries: { pos: number; size: number; entry: Entry }[] = [];
  doc.forEach((node, pos) => {
    const e = entryOf(node);
    if (e) return void entries.push({ pos, size: node.nodeSize, entry: e });
    const label = labelOf(node);
    if (label) labels.push({ pos, label });
  });
  const found: Scan = { items: [], loose: [], orphans: [], ids: entries.map((e) => e.entry.id) };
  for (const kind of KINDS) {
    const es = entries.filter((e) => e.entry.kind === kind);
    const ls = labels.filter((l) => l.label.kind === kind);
    const tie = tieFigures(
      es.map((e) => ({ id: e.entry.id, key: e.entry.key ?? "00000000", source: "", adapted: false, original: "", diagram: true })),
      ls.map((l) => ({ key: l.label.key, above: { code: true as const } })),
    );
    const tied = new Map<number, (typeof es)[number]>();
    es.forEach((e, i) => (tie[i] === null ? found.orphans.push(e) : tied.set(tie[i]!, e)));
    const count = new Map<string, number>();
    ls.forEach((l, j) => {
      const e = tied.get(j);
      if (!e) return void found.loose.push(l);
      const n = (count.get(l.label.word) ?? 0) + 1;
      count.set(l.label.word, n);
      found.items.push({ kind, word: l.label.word, id: e.entry.id, number: n, pos: l.pos, entryPos: e.pos, text: l.label.text, label: l.label, entry: e.entry });
    });
  }
  found.items.sort((a, b) => a.pos - b.pos);
  docCache.set(doc, found);
  return found;
}

/** Everything numbered in the document, in order. */
export const numberedOf = (doc: PMNode): NumberedInDoc[] => scan(doc).items;

/** A name made with no words to make it from. */
const STAND_IN = new RegExp(`^(?:tbl-(?:caption|table)|thm-(?:theorem|${THEOREM_WORDS.join("|").toLowerCase()}))(?:-\\d+)?$`);

/** Lines whose thing was deleted lately, by its key: cut and pasted back
 *  (or dragged: a delete and an insert), it keeps its id, and so the
 *  references to it. */
const deleted = new Map<string, Entry>();

/** Keep each line tied to what it describes: refresh its key after an
 *  edit, give a line to anything labelled without one, and delete a line
 *  whose thing is gone. */
function sync(state: EditorState): Transaction {
  const tr = state.tr;
  const now = scan(state.doc);
  // A name given before its words were typed ("tbl-caption", from the
  // menu) is made from them once the cursor has left, while nothing
  // refers to it yet.
  let referred: Set<string> | null = null;
  const names = [...now.ids];
  const head = state.selection.$head;
  const cursorIn = head.depth ? head.before(1) : -1;
  for (const x of now.items) {
    let id = x.id;
    if (STAND_IN.test(id) && x.pos !== cursorIn) {
      if (!referred) {
        referred = new Set();
        state.doc.descendants((n) => {
          const ref = n.isText ? n.marks.find((m) => m.type.name === FIGREF) : null;
          if (ref) referred!.add(String(ref.attrs.id));
        });
      }
      const better = numberedId(x.kind, x.label.text, names);
      if (!referred.has(id) && !STAND_IN.test(better)) {
        names.push(better);
        id = better;
      }
    }
    if (x.label.key === x.entry.key && id === x.id) continue;
    const node = state.doc.nodeAt(x.entryPos)!;
    tr.setNodeMarkup(node.type.name === "html" ? x.entryPos : x.entryPos + 1, null, { value: entryLine(x.kind, id, x.label.key) });
  }
  for (const o of [...now.orphans].sort((a, b) => b.pos - a.pos)) {
    if (o.entry.key) {
      deleted.delete(`${o.entry.kind} ${o.entry.key}`);
      deleted.set(`${o.entry.kind} ${o.entry.key}`, o.entry);
      if (deleted.size > 50) deleted.delete(deleted.keys().next().value!);
    }
    tr.delete(tr.mapping.map(o.pos), tr.mapping.map(o.pos + o.size));
  }
  const gone = new Set(now.orphans.map((o) => o.entry.id));
  const taken = now.ids.filter((id) => !gone.has(id));
  const { schema } = state;
  for (const l of now.loose) {
    const was = deleted.get(`${l.label.kind} ${l.label.key}`);
    const id = was && !taken.includes(was.id) ? was.id : numberedId(l.label.kind, l.label.kind === "equation" ? "" : l.label.text, taken);
    if (was) deleted.delete(`${l.label.kind} ${l.label.key}`);
    taken.push(id);
    tr.insert(tr.doc.content.size, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: entryLine(l.label.kind, id, l.label.key) })));
  }
  return tr;
}

/** Rewrite numbers that are out of step, in `tr` (on its document). */
function renumber(tr: Transaction): Transaction {
  const doc = tr.doc;
  const items = scan(doc).items;
  const by = new Map(items.map((x) => [x.id, x]));
  const edits: { from: number; to: number; text: string; marks: readonly Mark[] }[] = [];
  for (const x of items) {
    if (x.label.written === String(x.number)) continue;
    const node = doc.nodeAt(x.pos)!;
    const marks = node.type.name === MATH_BLOCK ? [] : node.firstChild!.marks;
    edits.push({ from: x.pos + 1 + x.label.numberFrom, to: x.pos + 1 + x.label.numberTo, text: String(x.number), marks });
  }
  doc.descendants((node, pos) => {
    const ref = node.isText ? node.marks.find((m) => m.type.name === FIGREF) : null;
    if (!ref || !kindOfId(String(ref.attrs.id))) return;
    const x = by.get(String(ref.attrs.id));
    const want = x ? `${x.word} ${x.number}` : `${/^[A-Z][a-z]+/.exec(node.text!)?.[0] ?? "Table"} ?`;
    if (node.text !== want) edits.push({ from: pos, to: pos + node.nodeSize, text: want, marks: node.marks });
  });
  for (const e of edits.sort((a, b) => b.from - a.from)) tr.replaceWith(e.from, e.to, doc.type.schema.text(e.text, e.marks));
  return tr;
}

/** After a change of ours: lines kept tied, then numbers in step. Only the
 *  numbers: left out of the undo history. */
function afterChange(state: EditorState): Transaction | null {
  // Not while the document is still arriving: the hidden lines of what
  // isn't in yet would be taken for a deleted thing's (open-in-pieces.ts).
  if (partlyOpen()) return null;
  const tr = sync(state);
  const tied = tr.docChanged;
  renumber(tr);
  if (!tr.docChanged) return null;
  markInternal(tr);
  return tied ? tr : tr.setMeta("addToHistory", false);
}

/** A freshly opened document: lines for what was labelled elsewhere, and
 *  numbers in step. Run when the editor is made, and again once a long
 *  document is all in (app.ts): until then it does nothing. */
export function numberedOpened(view: EditorView) {
  if (view.isDestroyed || !view.editable) return;
  const tr = afterChange(view.state);
  if (tr) view.dispatch(tr.setMeta("addToHistory", false));
}

const key = new PluginKey("numbered");
const decoCache = new WeakMap<PMNode, DecorationSet | null>();

export const numberedPlugin = $prose(
  () =>
    new Plugin({
      key,
      // Someone else's change in a shared document: their editor already did this.
      appendTransaction: (trs, _old, state) => (trs.some((t) => t.docChanged) && !trs.some(isRemote) ? afterChange(state) : null),
      view: (view) => {
        queueMicrotask(() => numberedOpened(view));
        return {};
      },
      props: {
        decorations(state) {
          const hit = decoCache.get(state.doc);
          if (hit !== undefined) return hit;
          const decos = scan(state.doc).items
            .filter((x) => x.kind !== "equation")
            .map((x) => Decoration.node(x.pos, x.pos + state.doc.nodeAt(x.pos)!.nodeSize, { class: x.kind === "table" ? "table-caption" : "theorem-block", "data-numbered": x.id }));
          const set = decos.length ? DecorationSet.create(state.doc, decos) : null;
          decoCache.set(state.doc, set);
          return set;
        },
      },
    }),
);

// ------------------------------------------------------------ commands

/** Refer to something numbered at the cursor: "Table 2" that stays in step. */
export function referToNumbered(view: EditorView, x: { id: string; word: string; number: number }) {
  const { schema, selection } = view.state;
  const text = schema.text(`${x.word} ${x.number}`, [schema.marks[FIGREF].create({ id: x.id })]);
  view.dispatch(view.state.tr.replaceWith(selection.from, selection.to, text).removeStoredMark(schema.marks[FIGREF]).scrollIntoView());
}

/** The top-level node the cursor is in, and where it starts. */
function blockAt(state: EditorState): { node: PMNode | null; pos: number } {
  const $h = state.selection.$head;
  return $h.depth ? { node: $h.node(1), pos: $h.before(1) } : { node: state.doc.nodeAt($h.pos), pos: $h.pos };
}

/** A caption over the table the cursor is in ("Table 1. Caption", the word
 *  selected to type over); `table`: a new table to put under it when the
 *  cursor isn't in one. */
export function addTableCaption(view: EditorView, table?: PMNode) {
  const { state } = view;
  const { schema } = state;
  const { node, pos } = blockAt(state);
  const inTable = node?.type.name === "table";
  if (!inTable && !table) return;
  const before = inTable ? state.doc.resolve(pos).nodeBefore : null;
  if (before && labelOf(before)?.kind === "table") {
    // It has one: go to it.
    return void view.dispatch(state.tr.setSelection(TextSelection.create(state.doc, pos - 1)).scrollIntoView());
  }
  const label = schema.text("Table 1.", [schema.marks.emphasis.create()]);
  const caption = schema.nodes.paragraph.create(null, [label, schema.text(" Caption")]);
  const empty = !inTable && node?.type.name === "paragraph" && node.content.size === 0;
  const tr = state.tr;
  if (inTable) tr.insert(pos, caption);
  else if (empty) tr.replaceWith(pos, pos + node!.nodeSize, [caption, table!]);
  else tr.insert(pos + (node?.nodeSize ?? 0), [caption, table!]);
  const at = inTable || empty ? pos : pos + (node?.nodeSize ?? 0);
  const from = at + 1 + label.nodeSize + 1;
  view.dispatch(tr.setSelection(TextSelection.create(tr.doc, from, from + "Caption".length)).scrollIntoView());
  view.focus();
}

/** Number the equation the cursor is in (a \tag at its end), or start a
 *  new numbered one. */
export function numberEquation(view: EditorView) {
  const { state } = view;
  const { node, pos } = blockAt(state);
  const type = state.schema.nodes[MATH_BLOCK];
  const tr = state.tr;
  if (node?.type === type) {
    if (TAG.test(node.textContent)) return;
    tr.insertText(`${node.textContent.trim() ? " " : ""}\\tag{1}`, pos + 1 + node.content.size);
    tr.setSelection(TextSelection.create(tr.doc, state.selection.head));
  } else {
    const block = type.create(null, state.schema.text(" \\tag{1}"));
    const empty = node?.type.name === "paragraph" && node.content.size === 0;
    const at = empty ? pos : pos + (node?.nodeSize ?? 0);
    if (empty) tr.replaceWith(pos, pos + node!.nodeSize, block);
    else tr.insert(at, block);
    tr.setSelection(TextSelection.create(tr.doc, at + 1));
  }
  view.dispatch(tr.scrollIntoView());
  view.focus();
}

/** A theorem-like paragraph after the cursor's block: "Theorem 1." in
 *  bold, then its statement. "Proof": "Proof." in italics, ending ∎. */
export function insertTheorem(view: EditorView, word: string) {
  const { state } = view;
  const { schema } = state;
  const { node, pos } = blockAt(state);
  const proof = word === "Proof";
  const label = proof ? schema.text("Proof.", [schema.marks.emphasis.create()]) : schema.text(`${word} 1.`, [schema.marks.strong.create()]);
  const para = schema.nodes.paragraph.create(null, proof ? [label, schema.text("  ∎")] : [label, schema.text(" ")]);
  const empty = node?.type.name === "paragraph" && node.content.size === 0;
  const at = empty ? pos : pos + (node?.nodeSize ?? 0);
  const tr = state.tr;
  if (empty) tr.replaceWith(pos, pos + node!.nodeSize, para);
  else tr.insert(at, para);
  tr.setSelection(TextSelection.create(tr.doc, at + 1 + label.nodeSize + 1)).removeStoredMark(schema.marks.strong).removeStoredMark(schema.marks.emphasis);
  view.dispatch(tr.scrollIntoView());
  view.focus();
}
