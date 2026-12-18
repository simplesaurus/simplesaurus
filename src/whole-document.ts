// Ctrl+A in a document opens a small window, Copy everything, Select
// everything and Delete everything, in place of selecting all the text.
// Those are what selecting everything is for, and the window is on screen
// at once in a
// document of any length: selecting 60,000 words held the window up for a
// second or more (the browser redraws the selection over every block), and
// only then could the copy or the delete begin.
//
// The keys that used to follow Ctrl+A still do: Ctrl+C copies everything,
// Ctrl+X cuts it, Delete or Backspace deletes it. Ctrl+A a second time
// selects everything as before, for whatever the window has no button for
// (pasting over the whole document, making all of it bold).

import { $prose } from "@milkdown/kit/utils";
import { AllSelection, Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { isSuggesting } from "./review/plugin";
import { attempt, el, openOverlay, toast } from "./ui";

export type WholeAction = "copy" | "cut" | "delete" | "select";

type Key = Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">;
/** (On a Mac, Ctrl+A is the system's "start of the line". The platform,
 *  as ProseMirror reads it for its own keys, so the two agree.) */
const MAC = typeof navigator !== "undefined" && /Mac|iP(hone|[oa]d)/.test(navigator.platform);
/** Ctrl, or ⌘ on a Mac, and nothing else held. */
const withCommand = (e: Key, mac: boolean) => (mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey) && !e.altKey && !e.shiftKey;

/** Is this the key that opens the window? */
export const opensMenu = (e: Key, mac = MAC) => withCommand(e, mac) && e.key.toLowerCase() === "a";

/** What a key pressed with the window open does to the whole document, if anything. */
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

/** The window: what can be done with all of the document, as buttons, and
 *  the keys that do the same. A window like Word count's, not a menu at
 *  the cursor: it is in the same place every time and says what each key
 *  does. */
function openWindow(view: EditorView) {
  const fixed = !view.editable;
  const dialog = el("div", "dialog confirm-dialog whole-document-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "The whole document");
  // One row for each thing: what it does, and the key that does the same.
  const cmd = MAC ? "⌘" : "Ctrl+";
  const rows = el("div", "whole-document-rows");
  const row = (label: string, keys: string, action: WholeAction, cls = "") => {
    const b = el("button", `whole-document-row ${cls}`.trim());
    b.append(el("span", undefined, label), el("kbd", undefined, keys));
    b.addEventListener("click", () => run(action));
    if (fixed && (action === "cut" || action === "delete")) {
      b.disabled = true;
      b.title = "This document can't be changed";
    }
    rows.append(b);
    return b;
  };
  const copy = row("Copy everything", `${cmd}C`, "copy");
  row("Cut everything", `${cmd}X`, "cut");
  row("Select everything", `${cmd}A`, "select");
  row("Delete everything", "Delete", "delete", "danger-text");
  const actions = el("div", "dialog-actions");
  const cancel = el("button", undefined, "Cancel");
  actions.append(cancel);
  dialog.append(el("h2", undefined, "The whole document"), rows, actions);
  const close = openOverlay(dialog, { window: { kind: "wholeDocument" }, onClose: () => view.focus() });
  const run = (action: WholeAction) => {
    close();
    void ACTIONS[action](view);
  };
  cancel.addEventListener("click", close);
  // The keys that followed Ctrl+A when it selected everything still do.
  dialog.addEventListener("keydown", (e) => {
    const action = followUp(e);
    if (!action || (fixed && (action === "cut" || action === "delete"))) return;
    e.preventDefault();
    e.stopPropagation();
    run(action);
  });
  copy.focus();
}

export const wholeDocument = $prose(
  () =>
    new Plugin({
      key: new PluginKey("whole-document"),
      props: {
        handleKeyDown(view, e) {
          if (!opensMenu(e)) return false;
          openWindow(view);
          return true;
        },
      },
    }),
);
