// A small "type a trigger, pick from a popup" helper for the editor.
// Used by both the :emoji: picker and the [^citation] picker.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";

export interface SuggestItem {
  key: string;
  label: string;
  detail?: string;
  icon?: string;
  disabled?: boolean;
}

export interface Range {
  from: number;
  to: number;
}

export interface SuggestConfig {
  name: string;
  /** Tested against the text before the cursor. Group 1 is the query; the
   *  whole match (group 0) is the range that gets replaced. */
  match: RegExp;
  items(query: string, state: EditorState): SuggestItem[];
  apply(view: EditorView, item: SuggestItem, range: Range, query: string): void;
}

/** Text in the current textblock before the cursor, or null where suggestions
 *  should not appear (code blocks, inline code, non-empty selections). */
export function textBeforeCursor(state: EditorState, max = 80): string | null {
  const { $from, empty } = state.selection;
  if (!empty || !$from.parent.isTextblock || $from.parent.type.spec.code) return null;
  if ($from.marks().some((m) => m.type.name === "inlineCode")) return null;
  const start = Math.max(0, $from.parentOffset - max);
  return $from.parent.textBetween(start, $from.parentOffset, undefined, "￼");
}

export function suggest(config: SuggestConfig) {
  return $prose(
    () =>
      new Plugin({
        key: new PluginKey(`suggest-${config.name}`),
        view(view) {
          const popup = document.createElement("div");
          popup.className = "suggest-popup";
          popup.hidden = true;
          document.body.appendChild(popup);

          let items: SuggestItem[] = [];
          let active = 0;
          let range: Range | null = null;
          let query = "";
          // Escape hides the popup until the query position changes.
          let dismissedAt = -1;

          const close = () => {
            // Only when open: setting it again still makes the browser re-check styles.
            if (!popup.hidden) popup.hidden = true;
            range = null;
          };

          const choose = (i: number) => {
            const item = items[i];
            if (!item || item.disabled || !range) return;
            const r = range;
            close();
            config.apply(view, item, r, query);
            view.focus();
          };

          const render = () => {
            popup.replaceChildren(
              ...items.map((item, i) => {
                const row = document.createElement("div");
                row.className = "suggest-item";
                if (i === active && !item.disabled) row.classList.add("active");
                if (item.disabled) row.classList.add("disabled");
                if (item.icon) {
                  const icon = document.createElement("span");
                  icon.className = "suggest-icon";
                  icon.textContent = item.icon;
                  row.appendChild(icon);
                }
                const text = document.createElement("span");
                text.className = "suggest-label";
                text.textContent = item.label;
                row.appendChild(text);
                if (item.detail) {
                  const detail = document.createElement("span");
                  detail.className = "suggest-detail";
                  detail.textContent = item.detail;
                  row.appendChild(detail);
                }
                row.addEventListener("mousedown", (e) => {
                  e.preventDefault();
                  choose(i);
                });
                return row;
              }),
            );
            popup.querySelector(".active")?.scrollIntoView({ block: "nearest" });
          };

          const update = (view: EditorView) => {
            const text = view.hasFocus() ? textBeforeCursor(view.state) : null;
            const m = text === null ? null : config.match.exec(text);
            if (!m) return close();
            const to = view.state.selection.from;
            const from = to - m[0].length;
            if (from === dismissedAt) return close();
            dismissedAt = -1;
            const q = m[1] ?? "";
            const next = config.items(q, view.state);
            if (next.length === 0) return close();
            if (q !== query || !range) active = 0;
            query = q;
            items = next;
            range = { from, to };
            active = Math.min(active, items.length - 1);
            if (items[active]?.disabled) active = items.findIndex((it) => !it.disabled);
            render();
            popup.hidden = false;

            const at = view.coordsAtPos(from);
            const below = at.bottom + 6;
            const h = popup.offsetHeight;
            popup.style.left = `${Math.min(at.left, window.innerWidth - popup.offsetWidth - 8)}px`;
            popup.style.top = `${below + h > window.innerHeight ? at.top - h - 6 : below}px`;
          };

          const move = (delta: number) => {
            const enabled = items.map((it, i) => (it.disabled ? -1 : i)).filter((i) => i >= 0);
            if (!enabled.length) return;
            const at = enabled.indexOf(active);
            active = enabled[(at + delta + enabled.length) % enabled.length];
            render();
          };

          // Capture phase on the parent, so this runs before ProseMirror's own
          // keymaps (Enter would otherwise split the paragraph).
          const onKeyDown = (e: KeyboardEvent) => {
            if (popup.hidden || !range) return;
            const handled = { ArrowDown: 1, ArrowUp: -1, Enter: 0, Tab: 0, Escape: 0 } as const;
            if (!(e.key in handled)) return;
            e.preventDefault();
            e.stopPropagation();
            if (e.key === "ArrowDown") move(1);
            else if (e.key === "ArrowUp") move(-1);
            else if (e.key === "Escape") {
              dismissedAt = range.from;
              close();
            } else choose(active);
          };
          const host = view.dom.parentElement ?? view.dom;
          host.addEventListener("keydown", onKeyDown, true);
          const onBlur = () => setTimeout(() => !view.hasFocus() && close(), 100);
          view.dom.addEventListener("blur", onBlur);

          return {
            update,
            destroy() {
              host.removeEventListener("keydown", onKeyDown, true);
              view.dom.removeEventListener("blur", onBlur);
              popup.remove();
            },
          };
        },
      }),
  );
}
