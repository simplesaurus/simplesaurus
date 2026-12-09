// Every button has a name, whether or not it shows one. The app's own
// icon buttons are given theirs where they are made; the formatting bar's
// are drawn by the editor library with an icon alone, so they are named
// here, by the key each was added under. A key with no name here still
// gets one (its key in words), and a development build says which, and
// says so for any control anywhere that a screen reader would have no
// name for.
import { unnamed } from "./element";

/** The formatting bar's buttons, by the key each is added under. */
export const TOP_BAR: Record<string, string> = {
  bold: "Bold (Ctrl+B)",
  italic: "Italic (Ctrl+I)",
  strikethrough: "Strikethrough",
  code: "Inline code",
  "bullet-list": "Bulleted list",
  "ordered-list": "Numbered list",
  "task-list": "Task list",
  link: "Link",
  image: "Picture",
  table: "Table",
  figure: "Figure from a source",
  "local-image": "Picture from this computer",
  "code-block": "Code block",
  math: "Maths",
  maths: "Maths",
  quote: "Quote",
  hr: "Dividing line",
};

const inWords = (key: string) => key.replace(/[-_]+/g, " ").replace(/^./, (c) => c.toUpperCase());

/** The name of the formatting-bar button added under `key`. */
export const topBarName = (key: string): string => TOP_BAR[key] ?? inWords(key);

/** Name the formatting bar's buttons in `root`, in the order of `keys`,
 *  and keep them named as the bar is drawn again. Returns the undo. */
export function nameTopBar(root: HTMLElement, keys: string[]): () => void {
  const missing = keys.filter((k) => !(k in TOP_BAR));
  if (missing.length && import.meta.env?.DEV) console.error(`Formatting-bar buttons without a name in src/a11y/names.ts: ${missing.join(", ")}`);
  let bar: HTMLElement | null = null;
  const name = () => {
    root.querySelectorAll<HTMLElement>(".top-bar-item").forEach((b, i) => {
      const said = keys[i] === undefined ? "" : topBarName(keys[i]);
      if (!said || b.getAttribute("aria-label") === said) return;
      b.setAttribute("aria-label", said);
      b.title = said;
    });
    root.querySelectorAll<HTMLElement>(".top-bar-item").forEach((b) => b.setAttribute("aria-pressed", String(b.classList.contains("active"))));
  };
  const watch = new MutationObserver(name);
  let tries = 0;
  const find = () => {
    bar = root.querySelector<HTMLElement>(".top-bar-inner")?.parentElement ?? null;
    if (bar) {
      name();
      watch.observe(bar, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"] });
    } else if (tries++ < 40) timer = setTimeout(find, 100);
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  find();
  return () => {
    clearTimeout(timer);
    watch.disconnect();
  };
}

/** The table handles' buttons, drawn by the editor library with an icon
 *  alone: by the handle they are on, in the order it draws them. */
export const TABLE_BUTTONS: Record<string, string[]> = {
  "col-drag-handle": ["Align column left", "Centre column", "Align column right", "Delete column"],
  "row-drag-handle": ["Delete row"],
  "x-line-drag-handle": ["Add row"],
  "y-line-drag-handle": ["Add column"],
};

/** Name the buttons on the tables' handles in `root`, and keep them named
 *  as tables are drawn. Returns the undo. */
export function nameTableButtons(root: HTMLElement): () => void {
  const name = () => {
    root.querySelectorAll<HTMLElement>(".milkdown-table-block [data-role]").forEach((handle) => {
      const names = TABLE_BUTTONS[handle.dataset.role ?? ""];
      if (!names) return;
      handle.querySelectorAll<HTMLElement>("button").forEach((b, i) => {
        const said = names[i];
        if (!said || b.getAttribute("aria-label") === said) return;
        b.setAttribute("aria-label", said);
        b.title = said;
      });
    });
  };
  let frame = 0;
  const later = () => {
    if (!frame) frame = requestAnimationFrame(() => ((frame = 0), name()));
  };
  const watch = new MutationObserver(later);
  name();
  watch.observe(root, { childList: true, subtree: true });
  return () => {
    cancelAnimationFrame(frame);
    watch.disconnect();
  };
}

/** In a development build: say when a control appears that a screen reader would have no name for. */
export function watchUnnamed() {
  if (!import.meta.env?.DEV || typeof MutationObserver !== "function") return;
  const told = new WeakSet<HTMLElement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const look = () => {
    const fresh = unnamed().filter((el) => !told.has(el));
    fresh.forEach((el) => told.add(el));
    if (fresh.length) console.error("Controls with no name for a screen reader (give each an aria-label):", fresh);
  };
  new MutationObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(look, 1500);
  }).observe(document.body, { childList: true, subtree: true });
}
