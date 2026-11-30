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
  const parsed = ctx.get(parserCtx)(forEditor(md)) as PMNode;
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

/** The document as it should be written to disk (review marks as comments). */
export function fileMarkdown(ctx: Ctx, doc: PMNode): string {
  const serialize = ctx.get(serializerCtx);
  const schema = doc.type.schema;
  const inlineMd = (nodes: PMNode[]) =>
    serialize(schema.topNodeType.create(null, schema.nodes.paragraph.create(null, nodes))).trim();
  // Dollar signs that would read as maths in the file are written \$ (maths.ts).
  // Suggestions and notes go into the file as quotes, in words (file-form.ts).
  return reviewOut(serialize(withEscapedDollars(toFileDoc(doc, schema, inlineMd))));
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

/** Ranges are applied right-to-left so earlier positions stay valid. */
function resolve(view: EditorView, item: Item, accept: boolean) {
  if (item.kind !== "suggestion") return;
  const { schema } = view.state;
  apply(view, (tr) => {
    for (const r of [...item.ranges].sort((a, b) => b.from - a.from)) {
      const removeText = (r.type === "add") !== accept;
      if (removeText) tr.delete(r.from, r.to);
      else tr.removeMark(r.from, r.to, schema.marks[r.type === "add" ? ADD : DEL]);
    }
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
