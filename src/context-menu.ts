// The document's right-click menu: Cut, Copy, Add note, Suggest an edit,
// Suggest deleting. Notes and suggestions work in Editing mode too, as in
// Google Docs. Table cells have their own menu (table-tools.ts), which
// starts with the same review items.

import { openFigureDialog } from "./figure-dialog";
import { spellingMenu } from "./grammar";
import { describeImage, imageAt } from "./local-images";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { EditorView as CodeView } from "@codemirror/view";
import { codeStart } from "./drag-across-code";
import { coordsAt } from "./review/code";
import { addNote, suggestReplace } from "./review/plugin";
import { wordAt } from "./review/model";
import { toast, showMenu, type MenuItem } from "./ui";

/** The selection, or the word at the cursor, within one paragraph. */
function targetRange(view: EditorView): { from: number; to: number } | null {
  const { state } = view;
  let { from, to } = state.selection;
  const $from = state.doc.resolve(from);
  if (!$from.parent.isTextblock) return null;
  if (from === to) {
    const word = wordAt($from.parent, $from.parentOffset);
    if (!word) return null;
    from = $from.start() + word[0];
    to = $from.start() + word[1];
  }
  return { from, to: Math.min(to, $from.end()) };
}

/** A small box to edit the target text; Enter records the suggestion. */
export function openSuggestBox(view: EditorView) {
  const range = targetRange(view);
  if (!range) return toast("Put the cursor on a word, or select some text");
  document.querySelector(".suggest-box")?.remove();
  const original = view.state.doc.textBetween(range.from, range.to, undefined, "￼");
  const box = document.createElement("div");
  box.className = "cite-card link-editor suggest-box";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Suggest an edit");
  const title = document.createElement("div");
  title.className = "suggest-box-title";
  title.textContent = "Suggest an edit";
  const input = document.createElement("textarea");
  input.className = "rcard-input";
  input.value = original;
  input.rows = Math.min(4, Math.ceil(original.length / 40) || 1);
  const hint = document.createElement("div");
  hint.className = "rcard-hint";
  hint.textContent = "Enter to suggest · leave empty to suggest deleting";
  const actions = document.createElement("div");
  actions.className = "link-editor-actions";
  const cancel = document.createElement("button");
  cancel.className = "link-editor-cancel";
  cancel.textContent = "Cancel";
  const ok = document.createElement("button");
  ok.className = "link-editor-save";
  ok.textContent = "Suggest";
  actions.append(Object.assign(document.createElement("span"), { style: "flex:1" }), cancel, ok);
  box.append(title, input, hint, actions);

  const close = () => {
    box.remove();
    document.removeEventListener("mousedown", outside, true);
    view.focus();
  };
  // (In code a line break is one; in a paragraph it is a space.)
  const inCode = !!view.state.doc.resolve(range.from).parent.type.spec.code;
  const apply = () => {
    suggestReplace(view, range.from, range.to, inCode ? input.value : input.value.replace(/\n/g, " "));
    close();
  };
  const outside = (e: MouseEvent) => !box.contains(e.target as Node) && close();
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      apply();
    } else if (e.key === "Escape") close();
  });
  cancel.addEventListener("click", close);
  ok.addEventListener("click", apply);
  document.addEventListener("mousedown", outside, true);
  document.body.append(box);
  const r = coordsAt(view, range.to);
  const h = box.offsetHeight;
  box.style.top = `${r.bottom + 8 + h > window.innerHeight - 8 ? r.top - h - 8 : r.bottom + 8}px`;
  box.style.left = `${Math.max(8, Math.min(r.left - 40, window.innerWidth - box.offsetWidth - 8))}px`;
  input.focus();
  input.select();
}

/** Review items shared by every right-click menu. */
export function reviewItems(view: EditorView): MenuItem[] {
  const hasSelection = !view.state.selection.empty;
  return [
    { label: "Add note", hint: "Ctrl+Alt+M", run: () => {
      const r = addNote(view);
      if (r === false) toast("Select some text to add a note");
      else if (r === "existing") toast("That text already has a note, so it's open for editing");
    } },
    { label: "Suggest an edit…", run: () => openSuggestBox(view) },
    {
      label: "Suggest deleting",
      run: () => suggestReplace(view, view.state.selection.from, view.state.selection.to, ""),
      disabled: hasSelection ? undefined : "Select the text to suggest deleting",
    },
  ];
}

/** The menu in a code block, opened by its own editor (review/code.ts):
 *  the document's editor doesn't hear of a click inside one. Cut, Copy and
 *  the review items, on the code selected or the word clicked. */
export function codeContextMenu(view: EditorView, cm: CodeView, e: MouseEvent): boolean {
  const block = cm.dom.closest<HTMLElement>(".milkdown-code-block");
  const start = block ? codeStart(view, block) : null;
  if (start === null) return false;
  e.preventDefault();
  // Right-clicking outside the selection moves the cursor there.
  const at = cm.posAtCoords({ x: e.clientX, y: e.clientY }, false);
  let { from, to } = cm.state.selection.main;
  cm.focus();
  if (at < from || at > to) {
    cm.dispatch({ selection: { anchor: at } });
    from = to = at;
  }
  // The document's selection is the code's (it follows by itself only
  // while the code has the keyboard).
  const size = view.state.doc.nodeAt(start - 1)?.content.size ?? 0;
  const sel = view.state.selection;
  if (sel.from !== start + from || sel.to !== start + to) {
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, start + Math.min(from, size), start + Math.min(to, size))));
  }
  const exec = (cmd: string) => () => {
    cm.focus();
    document.execCommand(cmd);
  };
  const none = from === to ? { disabled: "Nothing selected" } : {};
  showMenu({ kind: "context" }, { x: e.clientX, y: e.clientY }, [
    { label: "Cut", hint: "Ctrl+X", run: exec("cut"), ...none },
    { label: "Copy", hint: "Ctrl+C", run: exec("copy"), ...none },
    "sep",
    ...reviewItems(view),
  ]);
  return true;
}

export const contextMenu = $prose(
  () =>
    new Plugin({
      key: new PluginKey("context-menu"),
      props: {
        handleDOMEvents: {
          contextmenu(view, e) {
            const target = e.target as HTMLElement;
            // Tables have their own menu; widgets (diagram bars, archive list) none.
            // (An image is shown uneditable, but it has a menu.)
            const img = target instanceof HTMLImageElement ? target : null;
            if (!img && target.closest("td, th, [contenteditable=false]")) return false;
            e.preventDefault();
            // Right-clicking outside the selection moves the cursor there.
            const at = view.posAtCoords({ left: e.clientX, top: e.clientY });
            const { from, to } = view.state.selection;
            if (at && (at.pos < from || at.pos > to)) {
              view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(at.pos))));
            }
            const hasSelection = !view.state.selection.empty;
            // The image right-clicked, if any: where it is in the document.
            const imagePos = img ? [view.posAtDOM(img, 0)].flatMap((p) => [p, p - 1]).find((p) => p >= 0 && imageAt(view, p)) ?? null : null;
            const exec = (cmd: string) => () => {
              view.focus();
              document.execCommand(cmd);
            };
            // On an underlined word: its fixes, Add to dictionary, Ignore.
            const spelling = spellingMenu(target);
            showMenu({ kind: "context" }, { x: e.clientX, y: e.clientY }, [
              ...(spelling?.length ? [...spelling, "sep" as const] : []),
              { label: "Cut", hint: "Ctrl+X", run: exec("cut"), disabled: hasSelection ? undefined : "Nothing selected" },
              { label: "Copy", hint: "Ctrl+C", run: exec("copy"), disabled: hasSelection ? undefined : "Nothing selected" },
              "sep",
              ...reviewItems(view),
              "sep",
              // A link to an image or a page with one can become a figure.
              ...(target.closest("a[href^='http']")
                ? [{ label: "Make figure from this link…", run: () => openFigureDialog(view, (target.closest("a") as HTMLAnchorElement).href, at?.pos ?? from) }]
                : []),
              { label: "Add figure…", run: () => openFigureDialog(view, "", at?.pos ?? from) },
              // On an image: its description (alt text).
              ...(imagePos !== null ? ["sep" as const, { label: "Describe image…", run: () => describeImage(view, imagePos) }] : []),
            ]);
            return true;
          },
        },
      },
    }),
);
