// Suggesting mode, loading review markup, and accept / reject / resolve.

import { reviewOut } from "./file-form";
import { withEscapedDollars } from "../maths";
import { INTERNAL } from "../meta-blocks";
import { forEditor } from "../format/meta";
import { Transform } from "@milkdown/kit/prose/transform";
import { $prose } from "@milkdown/kit/utils";
import { parserCtx, serializerCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { ReplaceStep } from "@milkdown/kit/prose/transform";
import { Fragment, type Node as PMNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import { ADD, DEL, NOTE, collectItems, fromFileDoc, newNoteId, toFileDoc, wordAt, type Item } from "./model";
import { isRemote } from "../collab";
import { cancelIdle, whenIdle, type Deadline } from "../idle";

interface ReviewState {
  suggesting: boolean;
  /** A note whose text is being written in the margin. */
  editing: string | null;
}

export const reviewKey = new PluginKey<ReviewState>("review");

export const isSuggesting = (state: EditorState) => reviewKey.getState(state)?.suggesting ?? false;

export function setSuggesting(view: EditorView, on: boolean) {
  view.dispatch(view.state.tr.setMeta(reviewKey, { suggesting: on }));
}

export function setEditingNote(view: EditorView, id: string | null) {
  view.dispatch(view.state.tr.setMeta(reviewKey, { editing: id }));
}

// ------------------------------------------------------- file conversion

/** A document's file text as an editor document, its notes and suggestions
 *  (hidden markers in the file) made into marks and its front matter into
 *  a hidden block, as when it is opened. */
export function docFromFile(ctx: Ctx, md: string): PMNode {
  return docFromEditorText(ctx, forEditor(md));
}

/** The same for text already as the editor takes it (forEditor), or a
 *  part of such text: forEditor works on a whole file, and would take the
 *  hidden lines of things in the other parts for those of things deleted. */
export function docFromEditorText(ctx: Ctx, md: string): PMNode {
  const parsed = ctx.get(parserCtx)(md) as PMNode;
  return fromFileDoc(parsed, parsed.type.schema, (m) => parseInline(ctx, m)) ?? parsed;
}

function parseInline(ctx: Ctx, md: string): PMNode[] {
  if (!md.trim()) return [];
  const doc = ctx.get(parserCtx)(md) as PMNode;
  let found: PMNode[] | null = null;
  doc.descendants((n) => {
    if (found) return false;
    if (n.isTextblock) {
      found = [];
      n.forEach((c) => found!.push(c));
      return false;
    }
    return true;
  });
  return found ?? [];
}

/** The document as it should be written to disk (review marks as comments).
 *
 *  Made a block at a time and remembered with the block: an edit leaves
 *  every other top-level block the same object (per-block.ts), so the text
 *  for a save after a key is one block written out and the rest joined,
 *  where writing the whole of a long document holds the window for most of
 *  a second. The text is the one `wholeFileMarkdown` gives, to the byte:
 *  while the tests run each call is compared with it. */
export function fileMarkdown(ctx: Ctx, doc: PMNode): string {
  let md: string | null = null;
  try {
    md = blocksMarkdown(ctx, doc);
  } catch (e) {
    // Something a block at a time can't be sure of: the whole, as before.
    if (import.meta.env.DEV) console.warn("fileMarkdown: written whole,", e);
  }
  if (md === null) return wholeFileMarkdown(ctx, doc);
  if (import.meta.env.DEV) {
    const whole = wholeFileMarkdown(ctx, doc);
    if (md !== whole) {
      let at = 0;
      while (at < whole.length && whole[at] === md[at]) at++;
      const message = `fileMarkdown: a block at a time differs from the whole at ${at}: ${JSON.stringify(md.slice(Math.max(0, at - 40), at + 40))} for ${JSON.stringify(whole.slice(Math.max(0, at - 40), at + 40))}`;
      if (import.meta.env.MODE === "test") throw new Error(message);
      console.error(message);
      return whole;
    }
  }
  return md;
}

/** The document written out in one go: what `fileMarkdown` must equal. */
export function wholeFileMarkdown(ctx: Ctx, doc: PMNode): string {
  const serialize = ctx.get(serializerCtx);
  const schema = doc.type.schema;
  const inlineMd = (nodes: PMNode[]) =>
    serialize(schema.topNodeType.create(null, schema.nodes.paragraph.create(null, nodes))).trim();
  // Dollar signs that would read as maths in the file are written \$ (maths.ts).
  // Suggestions and notes go into the file as quotes, in words (file-form.ts).
  return reviewOut(serialize(withEscapedDollars(toFileDoc(doc, schema, inlineMd))));
}

/** A document's blocks written out ahead, a few in each idle moment, so
 *  that the first save after it opens costs what later ones do: the block
 *  typed in. (Without it that save writes out every block, a third of a
 *  second in a 60,000-word document, at the first pause in typing.)
 *  Returns how to stop (the document closing). */
export function fileMarkdownAhead(ctx: Ctx, view: EditorView): () => void {
  let id = 0;
  let stopped = false;
  const turn = (deadline: Deadline) => {
    if (stopped || view.isDestroyed) return;
    let wrote = 0;
    let done = true;
    try {
      // At least one group a turn, then for as long as the moment lasts.
      done = blocksMarkdown(ctx, view.state.doc, () => wrote++ === 0 || deadline.timeRemaining() > 2) !== null;
    } catch {
      // (fileMarkdown writes such a document whole.)
    }
    if (!done) id = whenIdle(turn, { timeout: 2000, wait: 30 });
  };
  id = whenIdle(turn, { timeout: 2000, wait: 30 });
  return () => {
    stopped = true;
    cancelIdle(id);
  };
}

/** A paragraph put after the blocks being written, to see where they end. */
const END = "simplesaurusblocksendhere";

/** Blocks written out together, as they come out inside a document. */
interface Written {
  blocks: PMNode[];
  md: string;
}
/** What has been written, by the first of its blocks, for each editor (its
 *  serializer and settings are its own). */
const written = new WeakMap<Ctx, WeakMap<PMNode, Written>>();
/** How many times blocks were written out and not remembered (for tests). */
export const blocksWritten = { count: 0 };

/** A list's bullet depends on the list before it (two lists in a row take
 *  different bullets, or they would read as one), so lists in a row are
 *  written together. Every other block comes out the same whatever is
 *  around it, except one holding a list straight after a list: the writer
 *  (remark) carries the bullet it last used into it, so a quote's list
 *  after a list takes the other bullet. It is written with the lists before
 *  it; after it the writer starts afresh. */
const isList = (node: PMNode) => node.type.name === "bullet_list" || node.type.name === "ordered_list";
const holdsList = (node: PMNode) => {
  let found = false;
  node.descendants((n) => !(found ||= isList(n)));
  return found;
};

/** `mayWrite` (when given): asked before each group of blocks that isn't
 *  remembered is written out; on "no" the rest is left, and the answer is
 *  null. (For writing ahead a little at a time: `fileMarkdownAhead`.) */
function blocksMarkdown(ctx: Ctx, doc: PMNode, mayWrite?: () => boolean): string | null {
  const serialize = ctx.get(serializerCtx);
  const schema = doc.type.schema;
  const inlineMd = (nodes: PMNode[]) =>
    serialize(schema.topNodeType.create(null, schema.nodes.paragraph!.create(null, nodes))).trim();
  let known = written.get(ctx);
  if (!known) written.set(ctx, (known = new WeakMap()));
  const end = schema.nodes.paragraph!.create(null, schema.text(END));
  const tail = `\n\n${END}\n`;
  let stopped = false;
  const write = (blocks: PMNode[]): string => {
    const hit = known.get(blocks[0]!);
    if (hit && hit.blocks.length === blocks.length && hit.blocks.every((b, i) => b === blocks[i])) return hit.md;
    if (stopped || (mayWrite && !mayWrite())) return (stopped = true), "";
    blocksWritten.count++;
    // With a paragraph after them: a document's text ends with a new line
    // that a block's own may or may not have, and this tells them apart.
    const out = serialize(withEscapedDollars(toFileDoc(doc.type.create(null, [...blocks, end]), schema, inlineMd)));
    if (!out.endsWith(tail)) throw new Error(`a ${blocks[0]!.type.name} ran into the block after it`);
    const md = out.slice(0, -tail.length);
    known.set(blocks[0]!, { blocks, md });
    return md;
  };
  const parts: string[] = [];
  let run: PMNode[] = [];
  // An empty paragraph at the very end isn't written (Milkdown's rule for
  // a document; one anywhere else is, as an empty line).
  const last = doc.lastChild;
  const leftOut = last?.type.name === "paragraph" && last.content.size === 0 ? doc.childCount - 1 : -1;
  doc.forEach((block, _at, index) => {
    if (index === leftOut) return;
    if (isList(block)) return void run.push(block);
    if (run.length && holdsList(block)) {
      parts.push(write([...run, block]));
      run = [];
      return;
    }
    if (run.length) parts.push(write(run));
    run = [];
    parts.push(write([block]));
  });
  if (run.length) parts.push(write(run));
  if (stopped) return null;
  // Blocks are a blank line apart, and the text ends with a new line.
  let md = parts.join("\n\n");
  if (md && !/[\n\r]$/.test(md)) md += "\n";
  return reviewOut(md);
}

// ------------------------------------------------------ suggesting mode

/** In suggesting mode, turn plain edits into suggestions after the fact:
 *  deleted text is put back marked as a deletion, inserted text is marked as
 *  an addition. Deleting your own suggested text really deletes it. */
function suggestify(trs: readonly Transaction[], oldState: EditorState, newState: EditorState): Transaction | null {
  if (!isSuggesting(oldState)) return null;
  const user = trs.filter(
    (t) => t.docChanged && !isRemote(t) && !t.getMeta(INTERNAL) && !t.getMeta("appendedTransaction") && !t.getMeta("history$"),
  );
  if (user.length === 0) return null;
  const schema = newState.schema;
  const addType = schema.marks[ADD];
  const delType = schema.marks[DEL];

  interface Edit { pos: number; deleted: Fragment; inserted: number; from: number; to: number }
  const edits: Edit[] = [];
  // Map a position from just after step i of transaction t to the final doc.
  const toFinal = (t: number, i: number, pos: number, assoc: number) => {
    pos = user[t].mapping.slice(i + 1).map(pos, assoc);
    for (let k = t + 1; k < user.length; k++) pos = user[k].mapping.map(pos, assoc);
    return pos;
  };
  user.forEach((tr, t) => {
    tr.steps.forEach((step, i) => {
      if (!(step instanceof ReplaceStep)) return;
      const before = tr.docs[i];
      const { from, to, slice } = step as ReplaceStep & { from: number; to: number };
      let deleted = Fragment.empty;
      if (from < to) {
        const $from = before.resolve(from);
        const $to = before.resolve(to);
        // Only inline deletions inside one paragraph become suggestions;
        // structural edits (joining paragraphs) go through as normal edits.
        if (!$from.sameParent($to) || !$from.parent.isTextblock) return;
        const kept: PMNode[] = [];
        before.slice(from, to).content.forEach((n) => {
          if (!n.marks.some((m) => m.type === addType)) kept.push(n.mark(delType.create().addToSet(n.marks)));
        });
        deleted = Fragment.fromArray(kept);
      }
      edits.push({ pos: toFinal(t, i, from, -1), deleted, inserted: slice.size, from, to });
    });
  });
  if (edits.length === 0) return null;

  const fix = newState.tr.setMeta(INTERNAL, true);
  for (const e of [...edits].sort((a, b) => b.pos - a.pos)) {
    const at = fix.mapping.map(e.pos, -1);
    if (e.inserted > 0) {
      fix.removeMark(at, at + e.inserted, delType);
      fix.addMark(at, at + e.inserted, addType.create());
    }
    if (e.deleted.size > 0) fix.insert(at, e.deleted);
  }

  // Put the cursor where Google Docs would: backspace moves left past the
  // struck-out text, delete moves right past it, typing stays after it.
  if (edits.length === 1) {
    const e = edits[0];
    const oldSel = oldState.selection;
    let cursor = e.pos + e.deleted.size + e.inserted;
    if (e.inserted === 0 && oldSel.empty) cursor = oldSel.head === e.to ? e.pos : e.pos + e.deleted.size;
    if (e.inserted === 0 && !oldSel.empty) cursor = e.pos;
    fix.setSelection(TextSelection.create(fix.doc, Math.min(cursor, fix.doc.content.size)));
  }
  return fix.docChanged ? fix : null;
}

// ------------------------------------------------- accept / reject / notes

function apply(view: EditorView, f: (tr: Transaction) => void) {
  const tr = view.state.tr.setMeta(INTERNAL, true);
  f(tr);
  if (tr.docChanged) view.dispatch(tr);
}

/** Whether a node holds nothing: no words, and nothing that stands in the
 *  text without being words (an image, a formula, a citation, a rule). */
function holdsNothing(node: PMNode): boolean {
  if (node.textContent.trim() !== "") return false;
  let found = false;
  node.descendants((n) => {
    if (n.isLeaf && !n.isText && !n.isTextblock && n.type.name !== "hardbreak") found = true;
    return !found;
  });
  return !found;
}

/** List items a removal has left with nothing in them go with it: deleting a
 *  bullet's words deletes the bullet, not leave an empty one. And a list
 *  left with no items goes too. `at`: where text was removed, mapped
 *  through `tr` already. Only items emptied here: one empty before stays. */
export function dropEmptiedItems(tr: Transform, at: number[]) {
  for (const pos of [...at].sort((a, b) => b - a)) {
    if (pos > tr.doc.content.size) continue;
    const $pos = tr.doc.resolve(pos);
    for (let d = $pos.depth; d > 0; d--) {
      const node = $pos.node(d);
      if (node.type.name !== "list_item") continue;
      if (!holdsNothing(node)) break;
      const list = $pos.node(d - 1);
      if (list.childCount === 1) tr.delete($pos.before(d - 1), $pos.after(d - 1));
      else tr.delete($pos.before(d), $pos.after(d));
      break;
    }
  }
}

/** Ranges are applied right-to-left so earlier positions stay valid. */
function resolve(view: EditorView, item: Item, accept: boolean) {
  if (item.kind !== "suggestion") return;
  const { schema } = view.state;
  apply(view, (tr) => {
    const removed: { pos: number; step: number }[] = [];
    for (const r of [...item.ranges].sort((a, b) => b.from - a.from)) {
      const removeText = (r.type === "add") !== accept;
      if (removeText) {
        tr.delete(r.from, r.to);
        removed.push({ pos: r.from, step: tr.steps.length });
      } else tr.removeMark(r.from, r.to, schema.marks[r.type === "add" ? ADD : DEL]);
    }
    // Each place, moved by what was deleted after it.
    dropEmptiedItems(tr, removed.map((r) => tr.mapping.slice(r.step).map(r.pos)));
  });
}

export const acceptItem = (view: EditorView, item: Item) => resolve(view, item, true);
export const rejectItem = (view: EditorView, item: Item) => resolve(view, item, false);

export function resolveAll(view: EditorView, accept: boolean) {
  const items = collectItems(view.state.doc).filter((i) => i.kind === "suggestion");
  apply(view, (tr) => {
    const ranges = items.flatMap((i) => (i.kind === "suggestion" ? i.ranges : [])).sort((a, b) => b.from - a.from);
    for (const r of ranges) {
      if ((r.type === "add") !== accept) tr.delete(r.from, r.to);
      else tr.removeMark(r.from, r.to, view.state.schema.marks[r.type === "add" ? ADD : DEL]);
    }
  });
}

/** A copy of `doc` with every suggestion accepted (or rejected): for
 *  exports, which mustn't touch the open document. */
export function resolvedDoc(doc: PMNode, accept: boolean): PMNode {
  const items = collectItems(doc).filter((i) => i.kind === "suggestion");
  const tr = new Transform(doc);
  const ranges = items.flatMap((i) => (i.kind === "suggestion" ? i.ranges : [])).sort((a, b) => b.from - a.from);
  for (const r of ranges) {
    if ((r.type === "add") !== accept) tr.delete(r.from, r.to);
    else tr.removeMark(r.from, r.to, doc.type.schema.marks[r.type === "add" ? ADD : DEL]);
  }
  return tr.doc;
}

/** Start a note on the selection (or the word at the cursor). If that text
 *  already has a note, open that note instead: one piece of text holds one
 *  note, and adding another would overwrite it. Returns false when there is
 *  no text to attach a note to; "existing" when an existing note opened. */
export function addNote(view: EditorView): boolean | "existing" {
  const { state } = view;
  let { from, to } = state.selection;
  const $from = state.doc.resolve(from);
  if (!$from.parent.isTextblock) return false;
  if (from === to) {
    const word = wordAt($from.parent, $from.parentOffset);
    if (!word) return false;
    from = $from.start() + word[0];
    to = $from.start() + word[1];
  }
  // Notes stay inside one paragraph.
  to = Math.min(to, $from.end());
  let existing: string | null = null;
  state.doc.nodesBetween(from, to, (n) => {
    const m = n.marks.find((mk) => mk.type.name === NOTE);
    if (m && !existing) existing = m.attrs.id as string;
  });
  if (existing) {
    view.dispatch(state.tr.setMeta(reviewKey, { editing: existing }));
    return "existing";
  }
  const id = newNoteId();
  const tr = state.tr
    .setMeta(INTERNAL, true)
    .addMark(from, to, state.schema.marks[NOTE].create({ id, text: "" }))
    .setMeta(reviewKey, { editing: id });
  view.dispatch(tr);
  return true;
}

function noteRange(state: EditorState, id: string): { from: number; to: number; mark: ReturnType<EditorState["schema"]["marks"][string]["create"]> } | null {
  let found: { from: number; to: number; mark: any } | null = null;
  state.doc.descendants((n, pos) => {
    const m = n.marks.find((mk) => mk.type.name === NOTE && mk.attrs.id === id);
    if (m) {
      if (!found) found = { from: pos, to: pos + n.nodeSize, mark: m };
      else found.to = pos + n.nodeSize;
    }
    return true;
  });
  return found;
}

export function setNoteText(view: EditorView, id: string, text: string) {
  const r = noteRange(view.state, id);
  if (!r) return;
  const type = view.state.schema.marks[NOTE];
  apply(view, (tr) => {
    tr.removeMark(r.from, r.to, type);
    tr.addMark(r.from, r.to, type.create({ id, text }));
    tr.setMeta(reviewKey, { editing: null });
  });
}

export function removeNote(view: EditorView, id: string) {
  const r = noteRange(view.state, id);
  if (!r) return;
  apply(view, (tr) => {
    tr.removeMark(r.from, r.to, r.mark);
    tr.setMeta(reviewKey, { editing: null });
  });
}

// ------------------------------------------------------------------ plugin

export function reviewPlugin(onReady?: (view: EditorView) => void) {
  return $prose(
    (ctx) =>
      new Plugin<ReviewState>({
        key: reviewKey,
        state: {
          init: () => ({ suggesting: false, editing: null }),
          apply: (tr, prev) => {
            const meta = tr.getMeta(reviewKey) as Partial<ReviewState> | undefined;
            return meta ? { ...prev, ...meta } : prev;
          },
        },
        appendTransaction: suggestify,
        view(view) {
          // Turn comment markers from the file into marks, once, without
          // creating an undo step.
          queueMicrotask(() => {
            if (view.isDestroyed) return;
            const converted = fromFileDoc(view.state.doc, view.state.schema, (md) => parseInline(ctx, md));
            if (converted) {
              const tr = view.state.tr
                .replaceWith(0, view.state.doc.content.size, converted.content)
                .setMeta(INTERNAL, true)
                .setMeta("addToHistory", false);
              view.dispatch(tr);
            }
            onReady?.(view);
          });
          return {};
        },
      }),
  );
}

/** Suggest replacing the text from..to with `text`, whatever the mode.
 *  Only the part that differs becomes the suggestion, so changing one word
 *  in a sentence strikes out and adds just that word. */
export function suggestReplace(view: EditorView, from: number, to: number, text: string) {
  const { state } = view;
  // Atoms count as one character (U+FFFC), so offsets map to positions.
  const old = state.doc.textBetween(from, to, undefined, "￼");
  let p = 0;
  while (p < old.length && p < text.length && old[p] === text[p]) p++;
  let s = 0;
  while (s < old.length - p && s < text.length - p && old[old.length - 1 - s] === text[text.length - 1 - s]) s++;
  const delFrom = from + p;
  const delTo = to - s;
  const added = text.slice(p, text.length - s);
  if (delFrom === delTo && !added) return;
  const { schema } = state;
  const tr = state.tr.setMeta(INTERNAL, true);
  if (added) {
    const marks = state.doc.resolve(delTo).marks().filter((m) => m.type.name !== DEL && m.type.name !== ADD);
    tr.insert(delTo, schema.text(added, [...marks, schema.marks[ADD].create()]));
  }
  if (delTo > delFrom) {
    // Text that is itself a suggested addition is simply removed; anything
    // else is marked as a suggested deletion. (Both lie before the inserted
    // text, so their positions are unchanged.)
    const own: [number, number][] = [];
    state.doc.nodesBetween(delFrom, delTo, (n, pos) => {
      if (n.isText && n.marks.some((m) => m.type.name === ADD)) own.push([Math.max(pos, delFrom), Math.min(pos + n.nodeSize, delTo)]);
    });
    tr.addMark(delFrom, delTo, schema.marks[DEL].create());
    for (const [a, b] of own.reverse()) tr.delete(a, b);
  }
  view.dispatch(tr);
}
