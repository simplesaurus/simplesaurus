// The small pieces every part of the interface is built from: elements,
// the toast, menus and dialogs. One copy of each, so they look and behave
// the same everywhere (see STYLE.md).

export function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** An element with properties and children: h("button", { class: "x", title: "…" }, child). */
export type Props<K extends keyof HTMLElementTagNameMap> = Omit<Partial<HTMLElementTagNameMap[K]>, "dataset"> & {
  class?: string;
  html?: string;
  dataset?: Record<string, string>;
};

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {} as Props<K>,
  ...children: (Node | string | null | false)[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  const { class: cls, html, dataset, ...rest } = props;
  if (cls) el.className = cls;
  if (html) el.innerHTML = html;
  if (dataset) Object.assign(el.dataset, dataset);
  Object.assign(el, rest);
  for (const c of children) if (c) el.append(c);
  return el;
}

/** Buttons act when pressed, not when let go (a click holds the button
 *  down for a tenth of a second or so): the press clicks the button, and
 *  the click the browser sends on letting go is dropped. The press doesn't
 *  move focus, so a dialog it opens keeps its own. The keyboard (Enter,
 *  Space) clicks as usual. Not in the editor (its own controls), and not
 *  on what can be dragged. Installed once, by main.ts. */
/** Bars that scroll sideways when their contents don't fit. */
const SIDE_BARS = ".folder-row, .template-strip, .doc-bar, .milkdown-top-bar, .settings-nav";

/** Over a bar that scrolls sideways, the wheel scrolls the bar and never the
 *  page: up and down move it sideways, and at its end nothing moves (the page
 *  scrolling instead would jump away from what the pointer is on). A bar
 *  whose contents fit doesn't scroll, so the wheel scrolls the page as usual.
 *  Not tables or code in a document: there the page must keep scrolling.
 *  Installed once, by main.ts. */
export function installSideScroll() {
  document.addEventListener(
    "wheel",
    (e) => {
      const bar = (e.target as Element).closest?.(SIDE_BARS) as HTMLElement | null;
      if (!bar || bar.scrollWidth <= bar.clientWidth + 1) return;
      e.preventDefault();
      // Lines or pages, not pixels: about a line of text each.
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? bar.clientWidth : 1;
      const step = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      bar.scrollLeft += step * unit;
    },
    { passive: false },
  );
}

export function installFastPress() {
  let handled = false;
  document.addEventListener(
    "mousedown",
    (e) => {
      handled = false;
      if (e.button !== 0 || e.ctrlKey || e.shiftKey || e.metaKey || e.altKey) return;
      // The innermost thing to press: a button inside a button (a folder
      // tab's ⋯) is pressed itself, not the tab around it, which would
      // choose the tab again and redraw it before the click arrived.
      const b = (e.target as Element).closest?.<HTMLElement>("button, [role='button']");
      if (!b || (b as HTMLButtonElement).disabled || b.closest(".milkdown, [draggable='true']")) return;
      e.preventDefault();
      handled = true;
      b.click();
    },
    true,
  );
  // The click from letting go, wherever it lands (what was pressed may have
  // made way for something else under the pointer).
  document.addEventListener(
    "click",
    (e) => {
      if (!handled || e.detail === 0) return;
      handled = false;
      e.stopImmediatePropagation();
      e.preventDefault();
    },
    true,
  );
}

/** Run `onClick` for each click on `b`. An action that takes a while (it
 *  returns a promise) shows the button busy until it's done, and further
 *  clicks meanwhile do nothing (STYLE.md: Buttons). */
export function onPress(b: HTMLElement, onClick: (e: MouseEvent) => unknown) {
  b.addEventListener("click", (e) => {
    if (b.getAttribute("aria-busy") === "true") return;
    const r = onClick(e);
    if (!(r instanceof Promise)) return;
    b.setAttribute("aria-busy", "true");
    void r.catch(() => {}).finally(() => b.removeAttribute("aria-busy"));
  });
}

export const iconButton = (icon: string, title: string, onClick: (e: MouseEvent) => unknown) => {
  const b = h("button", { class: "icon-button", title, html: icon });
  b.setAttribute("aria-label", title);
  onPress(b, onClick);
  return b;
};

export const toolButton = (icon: string, label: string, title: string, onClick: () => unknown) => {
  const b = h("button", { class: "tool-button", title, html: `${icon}<span>${label}</span>` });
  onPress(b, onClick);
  return b;
};

/** One element from a static template (only for markup written here, never
 *  for text from documents or the web). */
export function fromHtml(html: string): HTMLElement {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild as HTMLElement;
}

/** How long a toast saying `text` stays: long enough to read. A short one
 *  2.6 s; a longer one (a failure, with what to do) a twentieth of a second
 *  more for each character past forty, up to ten seconds. */
export const toastTime = (text: string) => Math.min(10000, 2600 + Math.max(0, text.length - 40) * 50);

/** A one-line message at the bottom left that goes away by itself (not
 *  while the pointer rests on it). */
export function toast(text: string) {
  document.querySelector(".toast")?.remove();
  const t = el("div", "toast", text);
  t.setAttribute("role", "status");
  document.body.append(t);
  let timer = setTimeout(() => t.remove(), toastTime(text));
  t.addEventListener("pointerenter", () => clearTimeout(timer));
  t.addEventListener("pointerleave", () => (timer = setTimeout(() => t.remove(), 1500)));
}

/** An error from the backend as a sentence: "Error: x" → "x". */
export const errorText = (e: unknown) => String(e instanceof Error ? e.message : e).replace(/^Error: /, "");

/** Run an action; if it fails, say so in a toast instead of failing silently. */
export async function attempt<T>(what: string, run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (e) {
    toast(`${what}: ${errorText(e)}`);
    return undefined;
  }
}

/** How to scroll something into view: smoothly, unless the person has
 *  asked their system for less motion (then at once). */
export const scrolling = (): ScrollBehavior => (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth");

// ------------------------------------------------------------------- menus

/** `disabled` as text says why, as the item's tooltip. */
export type MenuItem = { label: string; run: () => void; danger?: boolean; disabled?: boolean | string; hint?: string } | "sep";

let closeOpenMenu: (() => void) | null = null;
export const closeMenu = () => closeOpenMenu?.();

/** A menu under a button, or at a point (where the mouse was right-clicked).
 *  Clicking an item doesn't take focus from the editor. */
export function showMenu(at: HTMLElement | { x: number; y: number }, items: MenuItem[], cls = "") {
  closeMenu();
  const menu = el("div", `menu ${cls}`.trim());
  menu.setAttribute("role", "menu");
  for (const it of items) {
    if (it === "sep") {
      menu.append(el("div", "menu-sep"));
      continue;
    }
    const b = el("button", `menu-item${it.danger ? " danger" : ""}`);
    b.setAttribute("role", "menuitem");
    b.append(el("span", undefined, it.label));
    if (it.hint) b.append(el("small", undefined, it.hint));
    if (it.disabled) {
      b.disabled = true;
      if (typeof it.disabled === "string") b.title = it.disabled;
    }
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => {
      e.stopPropagation();
      close();
      it.run();
    });
    menu.append(b);
  }
  const outside = (e: MouseEvent) => !menu.contains(e.target as Node) && close();
  const anchored = at instanceof HTMLElement;
  // Escape closes it; the arrow keys, Home and End move through its items
  // (Tab still does, too).
  const esc = (e: KeyboardEvent) => {
    if (e.key === "Escape") return close();
    const move = { ArrowDown: 1, ArrowUp: -1, Home: 0, End: 0 }[e.key];
    if (move === undefined || !menu.contains(document.activeElement)) return;
    const all = [...menu.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
    const now = all.indexOf(document.activeElement as HTMLButtonElement);
    const next = e.key === "Home" ? 0 : e.key === "End" ? all.length - 1 : (now + move + all.length) % all.length;
    e.preventDefault();
    all[next]?.focus();
  };
  const close = () => {
    // The keyboard goes back to the button the menu opened from (only if
    // it was in the menu: one opened by the mouse leaves focus where it is).
    const back = anchored && menu.contains(document.activeElement);
    menu.remove();
    if (back && at.isConnected) at.focus();
    document.removeEventListener("mousedown", outside, true);
    document.removeEventListener("keydown", esc, true);
    if (closeOpenMenu === close) closeOpenMenu = null;
  };
  closeOpenMenu = close;
  document.addEventListener("mousedown", outside, true);
  document.addEventListener("keydown", esc, true);
  document.body.append(menu);
  const r = anchored ? at.getBoundingClientRect() : { top: at.y, bottom: at.y, left: at.x };
  const below = r.bottom + 4 + menu.offsetHeight <= window.innerHeight;
  const top = below ? r.bottom + (anchored ? 4 : 0) : r.top - menu.offsetHeight - (anchored ? 4 : 0);
  menu.style.top = `${Math.max(8, top)}px`;
  menu.style.left = `${Math.max(8, Math.min(r.left, window.innerWidth - menu.offsetWidth - 8))}px`;
  // From a button, the keyboard carries on into the menu.
  if (anchored) menu.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus();
}

// ------------------------------------------------------------ loading

/** Grey bars where content is coming (STYLE.md: Loading): one per entry of
 *  `widths` (percent of the line), the first drawn as a heading. */
export function placeholder(cls: string, widths: number[]): HTMLElement {
  const box = el("div", `placeholder ${cls}`);
  box.setAttribute("aria-busy", "true");
  box.setAttribute("aria-label", "Loading");
  widths.forEach((w, i) => {
    const bar = el("span", i === 0 ? "placeholder-bar placeholder-head" : "placeholder-bar");
    bar.style.width = `${w}%`;
    box.append(bar);
  });
  return box;
}

/** Run `ready` when the pointer rests on `el` (80 ms) or presses it: to make
 *  what `el` opens ahead of time, so opening it changes the screen at once
 *  (STYLE.md: Loading). `ready` must be cheap enough not to be noticed. */
export function whenPointerRests(el: HTMLElement, ready: () => void) {
  let timer = 0;
  el.addEventListener("pointerenter", () => {
    clearTimeout(timer);
    timer = window.setTimeout(ready, 80);
  });
  el.addEventListener("pointerleave", () => clearTimeout(timer));
  el.addEventListener("pointerdown", () => {
    clearTimeout(timer);
    ready();
  }, true);
}

/** Resolves once what's on screen now has been drawn: before work that
 *  holds the window up, so the change that started it shows first. */
export const nextPaint = () => new Promise<void>((done) => requestAnimationFrame(() => setTimeout(done)));

// ----------------------------------------------------------------- dialogs

/** Show `dialog` over the app. Escape or a click outside it closes it
 *  (unless `modal`); `onClose` runs however it closes. Returns `close`. */
export function openOverlay(dialog: HTMLElement, opts: { onClose?: () => void; modal?: boolean; cls?: string } = {}) {
  const overlay = el("div", `dialog-overlay ${opts.cls ?? ""}`.trim());
  // What had the keyboard when it opened: it gets it back on closing,
  // unless closing moved it somewhere on purpose (back to the editor).
  const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    const held = overlay.contains(document.activeElement) || document.activeElement === document.body;
    overlay.remove();
    markOverlays();
    document.removeEventListener("keydown", onKey, true);
    opts.onClose?.();
    if (held && (document.activeElement === document.body || !document.activeElement) && opener?.isConnected) opener.focus();
  };
  const topmost = () => document.querySelector(".dialog-overlay:last-of-type") === overlay;
  const onKey = (e: KeyboardEvent) => {
    // Tab stays inside the topmost dialog: past its last control it comes
    // round to its first (the page behind is dimmed and not for pressing).
    if (e.key === "Tab" && topmost()) {
      const all = focusable(dialog);
      if (!all.length) return e.preventDefault();
      const [first, last] = [all[0], all[all.length - 1]];
      const at = document.activeElement;
      if (!dialog.contains(at)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      } else if (e.shiftKey && at === first) {
        e.preventDefault();
        last.focus();
      }
      return;
    }
    // Only the topmost dialog answers Escape.
    if (e.key !== "Escape" || opts.modal || !topmost()) return;
    e.stopPropagation();
    close();
  };
  // Said to a screen reader as a dialog, named by its heading.
  if (!dialog.hasAttribute("role")) dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  const heading = dialog.querySelector("h1, h2, h3");
  if (heading && !dialog.hasAttribute("aria-label") && !dialog.hasAttribute("aria-labelledby")) {
    heading.id ||= `dialog-title-${++dialogs}`;
    dialog.setAttribute("aria-labelledby", heading.id);
  }
  if (!opts.modal) overlay.addEventListener("mousedown", (e) => e.target === overlay && close());
  document.addEventListener("keydown", onKey, true);
  (overlay as HTMLElement & { closeOverlay?: () => void }).closeOverlay = close;
  overlay.append(dialog);
  document.body.append(overlay);
  markOverlays();
  return close;
}

let dialogs = 0;

/** The controls of `root` that Tab stops at, in order. */
const focusable = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]')].filter(
    (e) => !(e as HTMLButtonElement).disabled && !e.hidden && e.getAttribute("aria-hidden") !== "true" && !e.closest("[hidden], [inert]"),
  );

/** `body.has-overlay` while a dialog is open (a class, not `body:has(…)`,
 *  which would make the browser re-check the page on every keystroke). */
const markOverlays = () => document.body.classList.toggle("has-overlay", !!document.querySelector(".dialog-overlay"));

/** Close the open dialogs (those whose overlay has class `cls`, or all),
 *  running each one's own clean-up. */
export function closeAllOverlays(cls = "") {
  for (const o of document.querySelectorAll<HTMLElement & { closeOverlay?: () => void }>(`.dialog-overlay${cls ? `.${cls}` : ""}`)) {
    if (o.closeOverlay) o.closeOverlay();
    else o.remove();
  }
  markOverlays();
}

/** Ask for a line of text ("Name"), in the app's own dialog: resolves to
 *  what was typed, trimmed, or null when cancelled or left empty. (The
 *  browser's own `prompt` isn't themed, stops the window's script while it
 *  is up, and not every system's webview shows one.) */
export function ask(o: { title: string; value?: string; ok: string }): Promise<string | null> {
  return new Promise((resolve) => {
    let answer: string | null = null;
    const dialog = el("div", "dialog confirm-dialog");
    const input = el("input");
    input.value = o.value ?? "";
    input.setAttribute("aria-label", o.title);
    const cancel = el("button", "ghost", "Cancel");
    const go = el("button", "primary", o.ok);
    const actions = el("div", "dialog-actions");
    actions.append(cancel, go);
    dialog.append(el("h2", undefined, o.title), input, actions);
    const close = openOverlay(dialog, { onClose: () => resolve(answer) });
    const done = () => {
      answer = input.value.trim() || null;
      close();
    };
    cancel.addEventListener("click", close);
    go.addEventListener("click", done);
    input.addEventListener("keydown", (e) => e.key === "Enter" && done());
    input.focus();
    input.select();
  });
}

/** "Delete 2026 and its 4 documents?": resolves true to go ahead. The safe
 *  choice is the highlighted one, so Enter never destroys anything. */
export function confirm(o: { title: string; body?: (Node | string)[]; ok: string; cancel?: string; cls?: string }): Promise<boolean> {
  return new Promise((resolve) => {
    let answer = false;
    const dialog = el("div", `dialog confirm-dialog ${o.cls ?? ""}`.trim());
    dialog.setAttribute("role", "alertdialog");
    const cancel = el("button", "primary", o.cancel ?? "Cancel");
    const go = el("button", "danger", o.ok);
    const actions = el("div", "dialog-actions");
    actions.append(go, cancel);
    dialog.append(el("h2", undefined, o.title), ...(o.body ?? []).map((b) => (typeof b === "string" ? el("p", "confirm-text", b) : b)), actions);
    const close = openOverlay(dialog, { onClose: () => resolve(answer) });
    cancel.addEventListener("click", close);
    go.addEventListener("click", () => {
      answer = true;
      close();
    });
    cancel.focus();
  });
}
