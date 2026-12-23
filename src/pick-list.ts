// A list to pick from that may be any length: only the rows near the view
// are on the page, so ten thousand cost what forty do. Every row is as tall
// as the next.
//
// To the keyboard and a screen reader it is a listbox: one stop for Tab,
// the arrow keys, Home, End and Page Up and Down move the current row, and
// Enter picks it. The list itself keeps the focus and names its current row
// (aria-activedescendant), so rows can come and go under it.

import { h } from "./ui";

export const ROW = 32;
/** Rows kept ready above and below the view. */
const SPARE = 12;

export interface PickList<T> {
  el: HTMLElement;
  /** Show `items`; the view and the current row stay where they were. */
  set: (items: readonly T[]) => void;
  /** Mark the item with this key as chosen (null: none), and show it if
   *  `reveal`. */
  choose: (key: string | null, reveal?: boolean) => void;
  /** The list was taken off the page and put back, which loses its scroll. */
  restore: () => void;
  focus: () => void;
  /** The row on the page for an item, if it is near the view. */
  rowOf: (key: string) => HTMLElement | null;
}

let lists = 0;

export function pickList<T>(o: {
  label: string;
  key: (item: T) => string;
  /** What is in an item's row; the list places the row and gives it its role. */
  row: (item: T) => HTMLElement;
  /** Pressed, or Enter on it. */
  pick: (item: T) => void;
  /** Its menu asked for: a right click, or the menu key. */
  menu?: (item: T, at: { x: number; y: number }) => void;
  /** Any other key, with the current item. */
  onKey?: (e: KeyboardEvent, item: T | undefined) => void;
}): PickList<T> {
  const id = `pick-${++lists}`;
  const inner = h("div", { class: "pick-rows" });
  inner.setAttribute("role", "presentation");
  const box = h("div", { class: "pick-list", tabIndex: 0 }, inner);
  box.setAttribute("role", "listbox");
  box.setAttribute("aria-label", o.label);
  let items: readonly T[] = [];
  let live = new Map<number, HTMLElement>();
  let chosen: string | null = null;
  /** The row the keyboard is on. */
  let current = 0;
  let top = 0;

  const at = (key: string | null) => (key === null ? -1 : items.findIndex((i) => o.key(i) === key));
  const mark = (row: HTMLElement, i: number) => {
    const item = items[i];
    row.setAttribute("aria-selected", String(item !== undefined && o.key(item) === chosen));
    row.classList.toggle("current", i === current);
  };
  const draw = () => {
    const first = Math.max(0, Math.floor(top / ROW) - SPARE);
    const last = Math.min(items.length, Math.ceil((top + (box.clientHeight || 800)) / ROW) + SPARE);
    const next = new Map<number, HTMLElement>();
    for (let i = first; i < last; i++) {
      const item = items[i];
      if (item === undefined) continue;
      let row = live.get(i);
      if (!row) {
        row = o.row(item);
        row.id = `${id}-${i}`;
        row.setAttribute("role", "option");
        row.setAttribute("aria-setsize", String(items.length));
        row.setAttribute("aria-posinset", String(i + 1));
        row.style.top = `${i * ROW}px`;
        row.style.height = `${ROW}px`;
        row.dataset.at = String(i);
        inner.append(row);
      }
      mark(row, i);
      next.set(i, row);
    }
    for (const [i, row] of live) if (!next.has(i)) row.remove();
    live = next;
    if (next.has(current)) box.setAttribute("aria-activedescendant", `${id}-${current}`);
    else box.removeAttribute("aria-activedescendant");
  };
  const scrollTo = (to: number) => {
    top = Math.max(0, Math.min(to, items.length * ROW - box.clientHeight));
    box.scrollTop = top;
  };
  const show = (i: number) => {
    const tall = box.clientHeight || 800;
    if (i * ROW < top) scrollTo(i * ROW);
    else if ((i + 1) * ROW > top + tall) scrollTo((i + 1) * ROW - tall);
  };
  const go = (i: number) => {
    current = Math.max(0, Math.min(items.length - 1, i));
    show(current);
    draw();
  };

  box.addEventListener("scroll", () => {
    // (Taken off the page, it scrolls to the top: not something anyone did.)
    if (!box.isConnected || box.scrollTop === top) return;
    top = box.scrollTop;
    draw();
  }, { passive: true });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => box.isConnected && draw()).observe(box);

  const itemAt = (e: Event) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>("[data-at]");
    return row && inner.contains(row) ? Number(row.dataset.at) : -1;
  };
  box.addEventListener("click", (e) => {
    const i = itemAt(e);
    const item = items[i];
    if (item === undefined) return;
    current = i;
    o.pick(item);
    draw();
  });
  box.addEventListener("contextmenu", (e) => {
    const pressed = itemAt(e);
    const i = pressed >= 0 ? pressed : current;
    const item = items[i];
    if (item === undefined || !o.menu) return;
    e.preventDefault();
    current = i;
    draw();
    // From the menu key there is no pointer: under the current row.
    const r = live.get(i)?.getBoundingClientRect();
    o.menu(item, pressed >= 0 || !r ? { x: e.clientX, y: e.clientY } : { x: r.left + 24, y: r.bottom });
  });
  box.addEventListener("keydown", (e) => {
    if (e.target !== box || e.ctrlKey || e.metaKey || e.altKey) return;
    const page = Math.max(1, Math.floor((box.clientHeight || 800) / ROW) - 1);
    const to = { ArrowDown: current + 1, ArrowUp: current - 1, PageDown: current + page, PageUp: current - page, Home: 0, End: items.length - 1 }[e.key];
    const item = items[current];
    if (to !== undefined) {
      e.preventDefault();
      go(to);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      if (item !== undefined) o.pick(item);
    } else o.onKey?.(e, item);
  });

  return {
    el: box,
    set: (next) => {
      const was = items[current];
      const key = was === undefined ? null : o.key(was);
      items = next;
      current = Math.max(0, at(key));
      inner.style.height = `${items.length * ROW}px`;
      for (const row of live.values()) row.remove();
      live = new Map();
      scrollTo(top);
      draw();
    },
    choose: (key, reveal = false) => {
      chosen = key;
      const i = at(key);
      if (i >= 0) {
        current = i;
        if (reveal) show(i);
      }
      draw();
    },
    restore: () => {
      box.scrollTop = top;
      draw();
    },
    focus: () => box.focus({ preventScroll: true }),
    rowOf: (key) => live.get(at(key)) ?? null,
  };
}
