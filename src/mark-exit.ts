// At the end of a paragraph that finishes in formatted text (strikethrough,
// bold, code, a suggestion…), there is nowhere to arrow into to get back to
// plain text. Pressing → there steps out of the formatting: the next thing
// typed is plain, shown by a small grey underscore after the cursor.
// Pressing → again moves on as usual.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import { DecorationSet } from "@milkdown/kit/prose/view";
import type { Mark } from "@milkdown/kit/prose/model";
import { widget } from "./a11y/widgets";

export const markExit = $prose(
  () =>
    new Plugin({
      key: new PluginKey("mark-exit"),
      props: {
        // The grey underscore: shown while stepped out (an explicit empty set
        // of stored marks) at the end of formatted text.
        decorations(state: EditorState) {
          const { selection, storedMarks } = state;
          if (!selection.empty || !storedMarks || storedMarks.length) return null;
          const $c = selection.$from;
          if ($c.parentOffset !== $c.parent.content.size || !$c.nodeBefore?.marks.length) return null;
          const hint = () => {
            const s = document.createElement("span");
            s.className = "mark-exit-hint";
            s.setAttribute("aria-hidden", "true");
            return s;
          };
          return DecorationSet.create(state.doc, [widget("mark-exit-hint", $c.pos, hint, { side: 1, key: "mark-exit-hint" })]);
        },
        handleKeyDown(view, e) {
          if (e.key !== "ArrowRight" || e.shiftKey || e.altKey || e.ctrlKey || e.metaKey) return false;
          const { selection, storedMarks } = view.state;
          if (!selection.empty) return false;
          const $c = selection.$from;
          if (!$c.parent.isTextblock || $c.parentOffset !== $c.parent.content.size) return false;
          // Already stepped out (an explicit empty set) — let the cursor move on.
          if (storedMarks && storedMarks.length === 0) return false;
          const active: readonly Mark[] = storedMarks ?? $c.nodeBefore?.marks ?? [];
          // Links are left alone: their own popup handles editing them. A
          // dollar sign written \$ (maths.ts) isn't formatting.
          if (!active.some((m) => m.type.name !== "link" && m.type.name !== "escaped_dollar")) return false;
          view.dispatch(view.state.tr.setStoredMarks([]));
          return true;
        },
      },
    }),
);
