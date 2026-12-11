// Notes and suggestions inside code blocks, on screen.
//
// A code block's text is drawn by a CodeMirror editor of its own, which
// shows the text and knows nothing of the marks on it (model.ts:
// codeWithReview). So the marks are given to it as its own decorations:
// added text underlined, deleted text struck out, noted text on the note
// colour, as in a paragraph. And since that editor takes the mouse's
// events itself, the right-click menu is opened from it (context-menu.ts).

import { Decoration, EditorView as CodeView, ViewPlugin, type DecorationSet } from "@codemirror/view";
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { $prose } from "@milkdown/kit/utils";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { editorOf } from "../code-pages";
import { ADD, DEL, NOTE, collectItems } from "./model";

/** A run of a code block's text with a review mark on it: offsets in the text. */
export interface Piece {
  from: number;
  to: number;
  kind: "add" | "del" | "note";
}

const pieces = new WeakMap<PMNode, Piece[]>();

/** The marked runs of a code block, in order. (Worked out once for each:
 *  a block is the same object until it changes.) */
export function piecesOf(block: PMNode): Piece[] {
  const hit = pieces.get(block);
  if (hit) return hit;
  const out: Piece[] = [];
  block.forEach((c, from) => {
    const to = from + c.nodeSize;
    for (const [name, kind] of [[NOTE, "note"], [ADD, "add"], [DEL, "del"]] as const) {
      if (!c.marks.some((m) => m.type.name === name)) continue;
      const last = out.findLast((p) => p.kind === kind);
      if (last && last.to === from) last.to = to;
      else out.push({ from, to, kind });
    }
  });
  pieces.set(block, out);
  return out;
}

// ------------------------------------------------------- in CodeMirror

const setPieces = StateEffect.define<Piece[]>();
const DRAWN = { add: Decoration.mark({ class: "cm-suggest-add" }), del: Decoration.mark({ class: "cm-suggest-del" }), note: Decoration.mark({ class: "cm-note" }) };

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) {
      if (!e.is(setPieces)) continue;
      const end = tr.state.doc.length;
      const ranges = e.value.filter((p) => p.from < p.to && p.to <= end).map((p) => DRAWN[p.kind].range(p.from, p.to));
      return Decoration.set(ranges, true);
    }
    // Until the document's own update says where they are now.
    return tr.docChanged ? value.map(tr.changes) : value;
  },
  provide: (f) => CodeView.decorations.from(f),
});

/** The document's editor, for the code blocks in it. (One document is open
 *  at a time; a code block made for another is in no editor here.) */
let editor: EditorView | null = null;
/** The block each code editor's marks were last drawn from. */
const shown = new WeakMap<CodeView, PMNode>();
/** The code editors showing marks now. */
const marked = new Set<CodeView>();

/** Where a document position is in a code block: its CodeMirror editor
 *  (null while the block is far from the screen and not made yet) and the
 *  position of the block's first character. Null outside code. */
export function codeAt(view: EditorView, pos: number): { cm: CodeView | null; start: number; block: PMNode } | null {
  const $pos = view.state.doc.resolve(Math.min(pos, view.state.doc.content.size));
  if (!$pos.parent.type.spec.code) return null;
  const dom = view.nodeDOM($pos.before());
  return { cm: dom instanceof HTMLElement ? editorOf(dom) : null, start: $pos.start(), block: $pos.parent };
}

/** Where a document position is on screen, in code or out of it. (The
 *  document's editor knows a code block only as a box.) */
export function coordsAt(view: EditorView, pos: number): { left: number; right: number; top: number; bottom: number } {
  const code = codeAt(view, pos);
  const inCode = code?.cm?.coordsAtPos(Math.min(pos - code.start, code.cm.state.doc.length));
  return inCode ?? view.coordsAtPos(pos);
}

const blocksWith = new WeakMap<PMNode, number[]>();
/** The positions of the code blocks that hold a note or a suggestion. */
function codeBlocksWithMarks(doc: PMNode): number[] {
  let out = blocksWith.get(doc);
  if (out) return out;
  const found = new Set<number>();
  for (const item of collectItems(doc)) {
    const $pos = doc.resolve(item.from);
    if ($pos.parent.type.spec.code) found.add($pos.start());
  }
  out = [...found];
  blocksWith.set(doc, out);
  return out;
}

/** Give each code block's marks to its editor, where they have changed. */
function draw(view: EditorView) {
  const seen = new Set<CodeView>();
  for (const start of codeBlocksWithMarks(view.state.doc)) {
    const code = codeAt(view, start);
    if (!code?.cm) continue;
    seen.add(code.cm);
    if (shown.get(code.cm) === code.block) continue;
    shown.set(code.cm, code.block);
    marked.add(code.cm);
    code.cm.dispatch({ effects: setPieces.of(piecesOf(code.block)) });
  }
  // Those whose last mark has gone (accepted, rejected, resolved).
  for (const cm of marked) {
    if (seen.has(cm)) continue;
    marked.delete(cm);
    shown.delete(cm);
    if (cm.dom.isConnected) cm.dispatch({ effects: setPieces.of([]) });
  }
}

/** For every code block's editor (crepe.ts): the marks drawn, from the
 *  moment it is made (a block far from the screen has no editor until it
 *  comes near), and the right-click menu `menu` opens. */
export function codeReviewExtension(menu: (view: EditorView, cm: CodeView, e: MouseEvent) => boolean): Extension {
  return [
    field,
    ViewPlugin.define(() => {
      // Once it is in the page.
      queueMicrotask(() => editor && !editor.isDestroyed && draw(editor));
      return {};
    }),
    CodeView.domEventHandlers({ contextmenu: (e, cm) => (editor && !editor.isDestroyed ? menu(editor, cm, e) : false) }),
  ];
}

export const codeReview = $prose(
  () =>
    new Plugin({
      key: new PluginKey("code-review"),
      view(view) {
        editor = view;
        let last: PMNode | null = null;
        const update = (v: EditorView) => {
          if (v.state.doc === last) return;
          last = v.state.doc;
          draw(v);
        };
        update(view);
        return {
          update,
          destroy() {
            if (editor === view) editor = null;
          },
        };
      },
    }),
);
