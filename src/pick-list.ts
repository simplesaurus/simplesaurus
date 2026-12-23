// A list to pick from that may be any length: only the rows near the view
// are on the page, so ten thousand cost what forty do. How tall each row is
// is known before it is made (`lines`), so that every row's place is.
//
// To the keyboard and a screen reader it is a listbox: one stop for Tab,
// the arrow keys, Home, End and Page Up and Down move the current row, and
// Enter picks it. The list itself keeps the focus and names its current row
// (aria-activedescendant), so rows can come and go under it.

import { h } from "./ui";

/** How tall a row of one line is, and what each line more adds. */
export const ROW = 32;
export const LINE = 18;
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
  /** Back to the first row: what is listed is another thing now. */
  toTop: () => void;
  /** The row on the page for an item, if it is near the view. */
  rowOf: (key: string) => HTMLElement | null;
}

let lists = 0;

export function pickList<T>(o: {
  label: string;
  key: (item: T) => string;
  /** What is in an item's row; the list places the row and gives it its role. */
  row: (item: T) => HTMLElement;
  /** How many lines an item takes in a list this wide (px); one, if not
   *  said. Asked of every item, so it must be cheap. */
  lines?: (item: T, width: number) => number;
  /** Pressed, or Enter on it. */
  pick: (item: T) => void;
  /** Its menu asked for: a right click, or the menu key. */
  menu?: (item: T, at: { x: number; y: number }) => void;
  /** The arrow keys came to this item. */
  reached?: (item: T) => void;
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
  /** Where each row starts, and at the end where the last one stops. */
  let starts: number[] = [0];
  /** The width the rows were placed for. */
  let wide = 0;
  const place = () => {
    wide = box.clientWidth;
    starts = [0];
    for (const item of items) starts.push(starts.at(-1)! + ROW + LINE * ((o.lines?.(item, wide) ?? 1) - 1));
    inner.style.height = `${starts.at(-1)!}px`;
    for (const row of live.values()) row.remove();
    live = new Map();
  };
  const start = (i: number) => starts[Math.max(0, Math.min(i, items.length))]!;
  /** The row at this height in the list. */
  const rowAt = (y: number) => {
    let [low, high] = [0, items.length];
    while (low < high) {
      const mid = (low + high) >> 1;
      if (starts[mid + 1]! <= y) low = mid + 1;
      else high = mid;
    }
    return low;
  };

  const at = (key: string | null) => (key === null ? -1 : items.findIndex((i) => o.key(i) === key));
  const mark = (row: HTMLElement, i: number) => {
    const item = items[i];
    row.setAttribute("aria-selected", String(item !== undefined && o.key(item) === chosen));
    row.classList.toggle("current", i === current);
  };
  const draw = () => {
    const first = Math.max(0, rowAt(top) - SPARE);
    const last = Math.min(items.length, rowAt(top + (box.clientHeight || 800)) + 1 + SPARE);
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
        row.style.top = `${start(i)}px`;
        row.style.height = `${start(i + 1) - start(i)}px`;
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
    top = Math.max(0, Math.min(to, start(items.length) - box.clientHeight));
    box.scrollTop = top;
  };
  const show = (i: number) => {
    const tall = box.clientHeight || 800;
    if (start(i) < top) scrollTo(start(i));
    else if (start(i + 1) > top + tall) scrollTo(start(i + 1) - tall);
  };
  const go = (i: number) => {
    current = Math.max(0, Math.min(items.length - 1, i));
    show(current);
    draw();
    const item = items[current];
    if (item !== undefined) o.reached?.(item);
  };

  box.addEventListener("scroll", () => {
    // (Taken off the page, it scrolls to the top: not something anyone did.)
    if (!box.isConnected || box.scrollTop === top) return;
    top = box.scrollTop;
    draw();
  }, { passive: true });
  if (typeof ResizeObserver !== "undefined") new ResizeObserver(() => {
    if (!box.isConnected) return;
    // Another width: names wrap elsewhere. The row at the top stays there.
    if (box.clientWidth && box.clientWidth !== wide) {
      const first = rowAt(top);
      const into = top - start(first);
      place();
      scrollTo(start(first) + into);
    }
    draw();
  }).observe(box);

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
      place();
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
    toTop: () => {
      current = 0;
      scrollTo(0);
      draw();
    },
    rowOf: (key) => live.get(at(key)) ?? null,
  };
}
