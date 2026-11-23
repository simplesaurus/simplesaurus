// Dragging selected text moves it. ProseMirror only knows a drop is its own
// drag (and so deletes the original) while it still holds the drag, and it
// lets go 50 ms after `dragend`. WebKitGTK can send `dragend` before `drop`,
// so the drop looked like text from outside and the text was copied.
// This keeps the drag until its drop arrives, or a few seconds pass.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

type Drag = NonNullable<EditorView["dragging"]>;

export const dragMove = $prose(() => {
  let held: { drag: Drag; text: string; until: number } | null = null;
  return new Plugin({
    key: new PluginKey("drag-move"),
    props: {
      handleDOMEvents: {
        dragstart(view, e) {
          held = null;
          // ProseMirror sets view.dragging after this handler, in the same event.
          queueMicrotask(() => {
            if (view.dragging) held = { drag: view.dragging, text: e.dataTransfer?.getData("text/plain") ?? "", until: Infinity };
          });
          return false;
        },
        dragend() {
          if (held) held.until = Date.now() + 5000;
          return false;
        },
        drop(view, e) {
          const h = held;
          held = null;
          if (!view.dragging && h && Date.now() < h.until && (e.dataTransfer?.getData("text/plain") ?? "") === h.text) view.dragging = h.drag;
          return false;
        },
      },
    },
  });
});
