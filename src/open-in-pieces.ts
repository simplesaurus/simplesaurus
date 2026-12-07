// The rest of a long document, after the editor has opened with its start
// (format/opening.ts says how it's split). A piece at a time, each after a
// frame has been drawn, so the window keeps answering; each goes in before
// the end of the file that came with the start (footnote definitions,
// hidden blocks), kept out of the undo history and out of Suggesting mode.
//
// The pieces must make the document opening the whole file would. Opening
// a file runs no plugin's after-a-change work (appendTransaction), and
// some would change what they see arrive: the table plugin, for one, pads
// a table whose rows have different numbers of cells. So each piece goes
// in as opening does, without it (putIn).

import type { Ctx } from "@milkdown/kit/ctx";
import { editorViewCtx } from "@milkdown/kit/core";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import type { EditorState, Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Opening } from "./format/opening";
import { docFromEditorText } from "./review/plugin";
import { markInternal } from "./meta-blocks";
import { nextPaint } from "./ui";

// While the rest is still to come, the editor holds the document's start
// and its end (footnote definitions, hidden blocks) with the middle
// missing. Work that keeps one part of a document in step with another
// (a hidden line for each numbered equation, a contents list for the
// headings) must wait: it would take the hidden lines of what hasn't
// arrived for those of things deleted, and delete them.
let partly = false;
/** Whether the open document is still arriving in pieces. */
export const partlyOpen = (): boolean => partly;
/** The document is opening in pieces (true), or all in or closed (false). */
export const setPartlyOpen = (on: boolean) => void (partly = on);

/** Where the next piece goes: before the last `tailNodes` top-level nodes. */
export function beforeTail(doc: PMNode, tailNodes: number): number {
  let pos = doc.content.size;
  for (let i = 0; i < tailNodes; i++) pos -= doc.child(doc.childCount - 1 - i).nodeSize;
  return pos;
}

/** A paragraph put between a piece and the end of the file when they are
 *  read together, to find where the piece's own blocks stop: surer than
 *  counting the end's blocks read alone. The text is read as the editor
 *  read the start (it is the editor's form already), never through
 *  forEditor again: that works on a whole file. */
const MARK = "simplesaurusPieceEndsHere";

/** `text` read with `tail` after it, as in the file: the blocks of the
 *  text, and how many blocks the tail made. */
function readBefore(ctx: Ctx, text: string, tail: string): { content: PMNode["content"]; tailNodes: number } {
  const read = docFromEditorText(ctx, tail ? `${text}\n\n${MARK}\n\n${tail}\n` : text);
  let pos = 0;
  for (let i = 0; i < read.childCount; i++) {
    const n = read.child(i);
    if (n.isTextblock && n.textContent === MARK) return { content: read.content.cut(0, pos), tailNodes: read.childCount - i - 1 };
    pos += n.nodeSize;
  }
  return { content: read.content, tailNodes: 0 };
}

/** How many blocks at the end of the open document are the end of the
 *  file (`o.tail`), which came with the start. */
export function tailNodesOf(ctx: Ctx, o: Opening): number {
  if (!o.tail) return 0;
  return readBefore(ctx, o.head.slice(0, o.head.lastIndexOf(o.tail)).trimEnd(), o.tail).tailNodes;
}

/** One piece in, as a transaction on `doc` (in `ctx`'s editor). The piece
 *  is read with the tail after it, as in the file: a citation is only a
 *  citation where its footnote's definition is in the same text. The
 *  tail's own nodes from that reading are left out (they're there already). */
export function addPiece(ctx: Ctx, tr: Transaction, piece: string, tail: string, tailNodes: number): Transaction {
  return markInternal(tr.insert(beforeTail(tr.doc, tailNodes), readBefore(ctx, piece, tail).content).setMeta("addToHistory", false));
}

/** Apply `tr` as opening a file would: without the plugins' after-a-change
 *  work. (ProseMirror's applyInner: the step of applyTransaction before that
 *  work; tests/opening.test.ts checks the result is as opening the file.) */
export function putIn(view: EditorView, tr: Transaction) {
  view.updateState((view.state as EditorState & { applyInner(tr: Transaction): EditorState }).applyInner(tr));
}

/** Put in the rest of `o`, a piece per frame. `run` reaches the editor
 *  (Milkdown's action); `alive()` says it's still the open document. False
 *  if it stopped (the document was closed meanwhile). */
export async function fillIn(run: <T>(f: (ctx: Ctx) => T) => T, o: Opening, alive: () => boolean): Promise<boolean> {
  const tailNodes = run((ctx) => tailNodesOf(ctx, o));
  for (const piece of o.rest) {
    await nextPaint();
    if (!alive()) return false;
    run((ctx) => {
      const view = ctx.get(editorViewCtx);
      putIn(view, addPiece(ctx, view.state.tr, piece, o.tail, tailNodes));
    });
  }
  return true;
}
