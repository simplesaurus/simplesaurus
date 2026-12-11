// Ctrl+A in a document opens a small menu, Copy everything and Delete
// everything, in place of selecting all the text. Those two are what
// selecting everything is for, and the menu is on screen at once in a
// document of any length: selecting 60,000 words held the window up for a
// second or more (the browser redraws the selection over every block), and
// only then could the copy or the delete begin.
//
// The keys that used to follow Ctrl+A still do: Ctrl+C copies everything,
// Ctrl+X cuts it, Delete or Backspace deletes it. Ctrl+A a second time
// selects everything as before, for whatever the menu has no item for
// (pasting over the whole document, making all of it bold).

import { $prose } from "@milkdown/kit/utils";
import { AllSelection, Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { isSuggesting } from "./review/plugin";
import { attempt, showMenu, toast } from "./ui";

export type WholeAction = "copy" | "cut" | "delete" | "select";

type Key = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;
/** (On a Mac, Ctrl+A is the system's "start of the line". The platform,
 *  as ProseMirror reads it for its own keys, so the two agree.) */
const MAC = typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
/** Ctrl, or ⌘ on a Mac, and nothing else held. */
const withCommand = (e: Key, mac: boolean) => (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;

/** Is this the key that opens the menu? */
export const opensMenu = (e: Key, mac = MAC) => withCommand(e, mac) && e.key.toLowerCase() === "a";

/** What a key pressed with the menu open does to the whole document, if anything. */
export function followUp(e: Key, mac = MAC): WholeAction | null {
  if (withCommand(e, mac)) return ({ c: "copy", x: "cut", a: "select" } as const)[e.key.toLowerCase()] ?? null;
  if (e.ctrlKey || e.metaKey || e.altKey) return null;
  return e.key === "Delete" || e.key === "Backspace" ? "delete" : null;
}

/** Everything deleted, as Select all then Delete did it: one step to undo,
 *  and in Suggesting mode a suggestion like any other deletion. */
export const deleteAll = (state: EditorState): Transaction => state.tr.setSelection(new AllSelection(state.doc)).deleteSelection().scrollIntoView();

/** The whole document on the clipboard, as copying a selection of all of
 *  it puts it there: formatted, and as Markdown for plain text. */
async function copyAll(view: EditorView) {
  const { doc } = view.state;
  const { dom, text } = view.serializeForClipboard(doc.slice(0, doc.content.size));
  try {
    const blob = (type: string, data: string) => new Blob([data], { type });
    await navigator.clipboard.write([new ClipboardItem({ "text/html": blob("text/html", dom.innerHTML), "text/plain": blob("text/plain", text) })]);
  } catch {
    // No formatted copy on this engine: the Markdown alone.
    await navigator.clipboard.writeText(text);
  }
}

const ACTIONS: Record<WholeAction, (view: EditorView) => unknown> = {
  copy: async (view) => (await attempt("Couldn't copy the document", async () => (await copyAll(view), true))) && toast("Copied the whole document"),
  // Cut deletes only what did reach the clipboard.
  cut: async (view) => (await attempt("Couldn't copy the document", async () => (await copyAll(view), true))) && ACTIONS.delete(view),
  delete: (view) => {
    if (!view.editable) return;
    const suggested = isSuggesting(view.state);
    view.dispatch(deleteAll(view.state));
    toast(suggested ? "Suggested deleting everything" : "Deleted everything: Ctrl+Z brings it back");
  },
  select: (view) => view.dispatch(view.state.tr.setSelection(new AllSelection(view.state.doc))),
};

/** Under the text cursor when it is on screen, or else near the top of the page. */
function place(view: EditorView): { x: number; y: number } {
  const page = (view.dom.closest(".editor-root") ?? view.dom).getBoundingClientRect();
  try {
    const at = view.coordsAtPos(view.state.selection.head);
    if (at.bottom > at.top && at.top >= page.top && at.bottom <= page.bottom) return { x: at.left, y: at.bottom + 4 };
  } catch {
    // The cursor's block isn't drawn (culling.ts).
  }
  return { x: page.left + page.width / 2 - 100, y: page.top + 24 };
}

function openMenu(view: EditorView) {
  const fixed = view.editable ? undefined : "This document can't be changed";
  showMenu(
    { kind: "context" },
    place(view),
    [
      { label: "Copy everything", hint: "Ctrl+C", run: () => void ACTIONS.copy(view) },
      { label: "Delete everything", hint: "Delete", danger: true, run: () => void ACTIONS.delete(view), ...(fixed ? { disabled: fixed } : {}) },
    ],
    "whole-document",
    {
      back: view.dom,
      label: "The whole document",
      key: (e) => {
        const action = followUp(e);
        if (!action || (fixed && (action === "cut" || action === "delete"))) return null;
        return () => void ACTIONS[action](view);
      },
    },
  );
}

export const wholeDocument = $prose(
  () =>
    new Plugin({
      key: new PluginKey("whole-document"),
      props: {
        handleKeyDown(view, e) {
          if (!opensMenu(e)) return false;
          openMenu(view);
          return true;
        },
      },
    }),
);
