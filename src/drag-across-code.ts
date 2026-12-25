// A drag that selects text may start or end part-way through a code block.
//
// A code block is an editor of its own (CodeMirror) inside the document's:
// the browser's selection can't run from one into the other, and the
// document's editor is told to leave every event inside a code block alone.
// So a drag from a paragraph stopped at the block's edge, a drag that began
// in a code block never left it, and a drag up into one from below put the
// cursor in the code and dropped the selection.
//
// Here the pointer decides instead: while the button is down and the drag
// has an end in a code block and the other outside it, the selection is set
// from where the pointer is. selection-ink.ts shows the part in the code.
// Copy, cut and paste then act on that selection.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { editorOf } from "./code-pages";

/** Code blocks: diagrams too, whose drawing is text in one. */
const CODE = ".milkdown-code-block";

/** How long after the button is let go the drag's selection is still held:
 *  the editor reads the browser's selection once more when it is. */
const HOLD_MS = 300;

/** Is `el` one of a code block's own controls (Copy, its language, a
 *  diagram's buttons)? A press there is the control's, never the start of
 *  a drag: taken for one begun in the text, it took the pointer's events
 *  from every code block, so the button let go over was no longer under
 *  the pointer, and Copy never heard its click. */
export const onCodeControl = (el: Element) => !!el.closest(CODE) && !!el.closest("button, input, select, textarea, a[href], [role='button'], [role='listbox'], [role='option']");

/** The document position of the first character of a code block's text. */
export function codeStart(view: EditorView, block: HTMLElement): number | null {
  let at = view.posAtDOM(block, 0);
  if (view.state.doc.nodeAt(at)?.type.name !== "code_block") at -= 1;
  return at >= 0 && view.state.doc.nodeAt(at)?.type.name === "code_block" ? at + 1 : null;
}

/** The document position at a point inside a code block. */
function posInCode(view: EditorView, block: HTMLElement, x: number, y: number): number | null {
  const cm = editorOf(block);
  const first = codeStart(view, block);
  if (!cm || first === null) return null;
  return first + Math.min(cm.posAtCoords({ x, y }, false), view.state.doc.nodeAt(first - 1)!.content.size);
}

export const dragAcrossCode = $prose(() => {
  /** The selection the drag asks for, and until when it is held. */
  let want: { anchor: number; head: number } | null = null;
  let until = 0;
  const key = new PluginKey("drag-across-code");
  return new Plugin({
    key,
    // The editor goes on reading the browser's selection during the drag,
    // which stops at the code block's edge: the drag's own is put back.
    appendTransaction(trs, _old, state) {
      if (!want || performance.now() > until || trs.some((tr) => tr.docChanged)) return null;
      // Put back once: if another rule changes it again (tables keep a
      // selection that leaves a cell to whole cells), that rule has it.
      if (trs.some((tr) => tr.getMeta(key))) return null;
      const { anchor, head } = state.selection;
      if (anchor === want.anchor && head === want.head) return null;
      if (Math.max(want.anchor, want.head) > state.doc.content.size) return null;
      return state.tr.setSelection(TextSelection.create(state.doc, want.anchor, want.head)).setMeta(key, true);
    },
    view(view) {
      let down = false;
      /** The code block the drag began in, if it began in one. */
      let origin: HTMLElement | null = null;
      /** Where the drag began, once it has had an end in a code block and one outside. */
      let anchor: number | null = null;
      /** While the code block's editor is being told its drag is over. */
      let ending = false;
      /** Where a plain press in the text landed. */
      let begun: number | null = null;
      const codeAt = (x: number, y: number) =>
        [...view.dom.querySelectorAll<HTMLElement>(CODE)].find((b) => {
          const r = b.getBoundingClientRect();
          return r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
        }) ?? null;
      const select = (head: number) => {
        want = { anchor: anchor!, head };
        until = Infinity;
        const sel = view.state.selection;
        if (sel.anchor !== anchor || sel.head !== head) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, anchor!, head)).setMeta(key, true));
      };
      const onDown = (e: MouseEvent) => {
        want = null;
        anchor = null;
        begun = null;
        down = e.button === 0 && e.target instanceof Element && view.dom.contains(e.target) && !onCodeControl(e.target);
        if (!down) return;
        // A plain press begins where it lands. (The editor's own selection
        // may not have caught up with the press by the first move.)
        if (!e.shiftKey && e.detail === 1) begun = view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? null;
        origin = (e.target as Element).closest(".cm-editor")?.closest<HTMLElement>(CODE) ?? null;
        // Begun in the text: code blocks take no part in the browser's own
        // selecting or in the pointer's events until the button is up.
        if (!origin) view.dom.classList.add("dragging-across-code");
      };
      const onMove = (e: MouseEvent) => {
        if (!down || !(e.buttons & 1) || view.isDestroyed) return;
        const over = codeAt(e.clientX, e.clientY);
        if (origin) {
          if (anchor === null) {
            if (over === origin) return;
            // It has left the code block it began in.
            const cm = editorOf(origin);
            const first = codeStart(view, origin);
            if (!cm || first === null) return void (down = false);
            anchor = first + cm.state.selection.main.anchor;
            // The code block's own editor is following the drag too, and
            // takes the cursor back as it goes. It stops when the button
            // is let go, so it is told that it has been.
            ending = true;
            document.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientX: e.clientX, clientY: e.clientY }));
            ending = false;
            view.dom.classList.add("dragging-across-code");
          }
        } else if (!over) {
          // In the text, the browser's selection is right.
          want = null;
          return;
        } else if (anchor === null) anchor = begun ?? view.state.selection.anchor;
        const head = over ? posInCode(view, over, e.clientX, e.clientY) : (view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos ?? null);
        if (head === null) return;
        select(head);
        // After, not before: taking the cursor puts the selection into the
        // page, and one still inside a code block hands it straight back.
        if (!view.hasFocus()) view.focus();
      };
      const onUp = () => {
        if (ending) return;
        down = false;
        view.dom.classList.remove("dragging-across-code");
        if (want) until = performance.now() + HOLD_MS;
      };
      const onKey = () => (want = null);
      // The browser sends copy, cut and paste to where its selection
      // starts, which for such a selection is the code block: the editor
      // leaves events there alone, so nothing was copied. They are done
      // here, the way the editor does them.
      const onClipboard = (e: ClipboardEvent) => {
        const { selection } = view.state;
        const block = e.target instanceof Node ? (e.target instanceof Element ? e.target : e.target.parentElement)?.closest<HTMLElement>(CODE) : null;
        if (!block || !view.dom.contains(block) || selection.empty || !view.hasFocus() || !e.clipboardData) return;
        const first = codeStart(view, block);
        if (first === null) return;
        const last = first + view.state.doc.nodeAt(first - 1)!.content.size;
        if (selection.from >= first && selection.to <= last) return; // The code block's own.
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "paste") {
          if (!view.editable) return;
          const html = e.clipboardData.getData("text/html");
          if (html) view.pasteHTML(html, e);
          else view.pasteText(e.clipboardData.getData("text/plain"), e);
          return;
        }
        const { dom, text } = view.serializeForClipboard(selection.content());
        e.clipboardData.clearData();
        e.clipboardData.setData("text/html", dom.innerHTML);
        e.clipboardData.setData("text/plain", text);
        if (e.type === "cut" && view.editable) view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
      };
      for (const type of ["copy", "cut", "paste"] as const) document.addEventListener(type, onClipboard, true);
      document.addEventListener("mousedown", onDown, true);
      document.addEventListener("mousemove", onMove, true);
      document.addEventListener("mouseup", onUp, true);
      document.addEventListener("keydown", onKey, true);
      return {
        destroy() {
          document.removeEventListener("mousedown", onDown, true);
          document.removeEventListener("mousemove", onMove, true);
          document.removeEventListener("mouseup", onUp, true);
          document.removeEventListener("keydown", onKey, true);
          for (const type of ["copy", "cut", "paste"] as const) document.removeEventListener(type, onClipboard, true);
        },
      };
    },
  });
});
