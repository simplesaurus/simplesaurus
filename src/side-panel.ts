// The panels beside the open document, one in each of three slots: the
// files tree ("files"); attachments ("left"); and a source, the citations
// list or version history ("right"). Opening a panel closes what was in its
// slot (running its own clean-up). The corner buttons follow along through
// onPanelsChange.
//
// A slot's name is the layout's; the side of the document it is drawn on
// is the person's choice (Settings → Editor → Side panels). Two slots on
// the same side sit next to each other: the files tree outermost, then
// attachments, then the right-hand slot nearest the text.

import { layoutNow, onLayout, refused, send } from "./layout-driver";
import type { FilesPanel, LeftPanel, RightPanel } from "./layout/layout";
import { settings } from "./settings";
import { endResizing, startResizing } from "./resizing";

/** A slot beside the document (see above). */
export type Side = "files" | "left" | "right";
const SLOTS = ["files", "left", "right"] as const;
type Panel = FilesPanel | LeftPanel | RightPanel;

/** Which side of the document `slot` is drawn on. */
export const drawnSide = (slot: Side): "left" | "right" =>
  slot === "files" ? settings.filesSide : slot === "left" ? settings.attachmentsSide : settings.sourcesSide;

/** How far from the text each slot sits, when two share a side. */
const DISTANCE: Record<Side, number> = { right: 1, left: 2, files: 3 };

// Which panel is in each slot is the layout's to say (layout-driver.ts):
// opening and closing one asks the machine, and the panels drawn follow
// the layout. So a panel goes when the layout says it has (the document
// was left, another took its slot) with nothing here told to close it.
/** `onClose` is told the panel taking the slot's place, if any. */
type OnClose = (next: Panel | null) => void;
const open: Record<Side, { el: HTMLElement; panel: Panel; onClose?: OnClose } | null> = { files: null, left: null, right: null };
const watchers = new Set<() => void>();
const changed = () => {
  watchers.forEach((f) => f());
  nudge();
};

/** Told whenever a panel opens or closes. Returns the unsubscribe. */
export const onPanelsChange = (f: () => void) => (watchers.add(f), () => void watchers.delete(f));

/** The panel in `slot`, if it has class `cls` (or any, with no `cls`). */
export const panelOn = (slot: Side, cls?: string) => {
  const el = open[slot]?.el;
  return el && (!cls || el.classList.contains(cls)) ? el : null;
};

/** The panel the layout has in `slot` now. */
function panelNow(slot: Side): Panel | null {
  const screen = layoutNow().screen;
  if (screen.kind === "guestDocument") return slot === "right" ? screen.right : null;
  if (screen.kind !== "document") return null;
  if (slot === "right") return screen.right;
  if (screen.place === "outside") return null;
  if (slot === "files") return screen.files;
  return screen.place === "linked" ? null : screen.left;
}

export function closePanel(slot: Side) {
  if (open[slot]) send({ kind: "closePanel", side: slot });
}

export function closeAllPanels() {
  for (const slot of SLOTS) closePanel(slot);
}

/** The layout no longer has the panel drawn in `slot`: its drawing goes. */
function remove(slot: Side) {
  const o = open[slot];
  if (!o) return;
  open[slot] = null;
  o.el.remove();
  if (slot === "right") document.querySelector(".editor-page")?.classList.remove("with-source");
  o.onClose?.(panelNow(slot));
  changed();
}
onLayout(() => {
  for (const slot of SLOTS) if (open[slot] && open[slot].panel !== panelNow(slot)) remove(slot);
});

/** Put `el`, the panel of `slot`, on its side of `body`. */
function place(slot: Side, el: HTMLElement, body: HTMLElement) {
  const side = drawnSide(slot);
  el.classList.toggle("on-left", side === "left");
  el.classList.toggle("on-right", side === "right");
  el.style.order = String(side === "left" ? -DISTANCE[slot] : DISTANCE[slot]);
  if (el.parentElement !== body) body.append(el);
}

/** Show `el` in `slot` beside the document, as the layout's panel `panel`,
 *  in place of what that slot showed. False if the layout has no place
 *  for it (no document is open, or a window is on top). With `width`, it
 *  remembers its width (under `width.key`) and gets a grip on its inner
 *  edge to drag. */
export function openPanel(
  slot: Side,
  el: HTMLElement,
  panel: Panel,
  opts: { onClose?: OnClose; width?: { key: string; min: number; onResized?: () => void } } = {},
): boolean {
  const body = document.querySelector<HTMLElement>(".editor-body");
  if (!body) return false;
  // Another panel in the slot is replaced where it stands: the layout takes
  // it away as the new one comes (onLayout above), in the same task, so no
  // frame is drawn without a panel there. Only the same panel asked for
  // again is closed first, so that it is drawn again.
  const was = open[slot];
  if (was && JSON.stringify(was.panel) === JSON.stringify(panel)) closePanel(slot);
  send({ kind: "openPanel", panel });
  if (panelNow(slot) !== panel || open[slot]) {
    refused(`panel ${panel.kind}`);
    return false;
  }
  open[slot] = { el, panel, onClose: opts.onClose };
  el.classList.add("side-panel");
  place(slot, el, body);
  if (slot === "right") body.closest(".editor-page")?.classList.add("with-source");
  if (opts.width) resizable(slot, el, body, opts.width);
  // A slot that was empty: over the document for its first frame, then
  // beside it, so the document fitting the narrower space (in a long one, a
  // moment's work) comes after the panel is on screen. One that had a panel
  // already had its room: the new panel takes it at once. (Over the
  // document for a frame, the document would spread into the room and come
  // back: the window flickered.)
  if (!was) {
    el.classList.add("arriving");
    requestAnimationFrame(() => setTimeout(() => (el.classList.remove("arriving"), nudge())));
  }
  changed();
  return true;
}

/** The panel in `slot` now shows `panel`, drawn in the same element: it
 *  turns to another page of its own and nothing in it is drawn again. False
 *  if the layout doesn't allow it now (a window is on top). */
export function turnPanel(slot: Side, panel: Panel): boolean {
  const o = open[slot];
  if (!o) return false;
  const was = o.panel;
  if (JSON.stringify(was) === JSON.stringify(panel)) return true;
  // Set first: the layout's hearers take away a panel that isn't its own.
  o.panel = panel;
  send({ kind: "openPanel", panel });
  if (panelNow(slot) === panel) return true;
  o.panel = was;
  return false;
}

/** The open document's screen was made again (another document opened)
 *  with a panel the layout kept, the files tree: it moves into `body`. */
export function adoptPanels(body: HTMLElement) {
  for (const slot of SLOTS) {
    const o = open[slot];
    if (o && o.el.parentElement !== body) place(slot, o.el, body);
  }
}

// A side changed in Settings: each open panel moves there.
if (typeof window !== "undefined")
  window.addEventListener("simplesaurus:panel-sides", () => {
    for (const slot of SLOTS) {
      const o = open[slot];
      const body = o?.el.parentElement;
      if (o && body) place(slot, o.el, body);
    }
    changed();
  });

// ------------------------------------------------ the page beside them

/** Room kept between a panel and the page (px). */
const GAP = 24;
let watched: { center: HTMLElement | null; page: Element | null } = { center: null, page: null };
const resized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => nudge());

/** With panels open on the left only, the page sits a little to the left
 *  of the middle of the room they leave: by up to a quarter of their width
 *  and half the room beside it, so it still looks centred, and never closer
 *  to them than GAP. It is moved as drawn (its own `left`), so no line of the
 *  text wraps differently. Measured again whenever the panels, the window
 *  or the page change size. */
function nudge() {
  if (typeof document === "undefined") return;
  const center = document.querySelector<HTMLElement>(".editor-body > .editor-center");
  const page = center?.querySelector<HTMLElement>(".ProseMirror") ?? null;
  if (resized && (center !== watched.center || page !== watched.page)) {
    resized.disconnect();
    if (center) resized.observe(center);
    if (page) resized.observe(page);
    watched = { center, page };
  }
  if (!center || !page) return;
  const shown = SLOTS.filter((slot) => open[slot]?.el.isConnected && !open[slot]!.el.classList.contains("arriving"));
  const left = shown.filter((slot) => drawnSide(slot) === "left");
  const was = -parseFloat(page.style.left) || 0;
  let by = 0;
  if (left.length && left.length === shown.length) {
    // The room left of the page as it would be without a nudge.
    const room = page.getBoundingClientRect().left - center.getBoundingClientRect().left + was;
    const width = left.reduce((sum, slot) => sum + open[slot]!.el.offsetWidth, 0);
    // A quarter of the panels' width, and at most half the room beside the
    // page: nearer the middle of the window, while still sitting between
    // the panels and the window's edge.
    by = Math.round(Math.max(0, Math.min(width / 4, (room - GAP) / 2)));
  }
  // Set on the page itself: a value its ancestors pass down would restyle
  // every element of the document at each change, as when an edge is dragged.
  if (Math.abs(by - was) >= 1) page.style.left = by ? `${-by}px` : "";
}
// A new document's screen: measured once it is drawn.
onLayout(() => requestAnimationFrame(nudge));

/** A grip on the panel's inner edge (whichever side it is drawn on) that
 *  drags its width. */
function resizable(slot: Side, el: HTMLElement, body: HTMLElement, w: { key: string; min: number; onResized?: () => void }) {
  try {
    const saved = Number(localStorage.getItem(w.key));
    if (saved) el.style.width = `${saved}px`;
  } catch {
    /* no storage: the default width */
  }
  const grip = document.createElement("div");
  grip.className = "panel-grip";
  grip.setAttribute("aria-hidden", "true");
  grip.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    const startX = e.clientX;
    const start = el.offsetWidth;
    const max = body.clientWidth - 360;
    const onLeft = drawnSide(slot) === "left";
    el.classList.add("resizing");
    // The document reflows as the edge moves; the editor's own measuring
    // of a new width waits until it is let go (resizing.ts).
    startResizing();
    // The pointer stays the grip's wherever it goes, over a page shown in
    // the panel or out of the window.
    grip.setPointerCapture(e.pointerId);
    // One new width a frame, however many moves arrive in it.
    let x = startX;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const dx = onLeft ? x - startX : startX - x;
      el.style.width = `${Math.max(w.min, Math.min(max, start + dx))}px`;
      nudge();
    };
    const move = (m: PointerEvent) => {
      x = m.clientX;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const up = () => {
      if (frame) cancelAnimationFrame(frame);
      apply();
      el.classList.remove("resizing");
      grip.removeEventListener("pointermove", move);
      grip.removeEventListener("pointerup", up);
      grip.removeEventListener("pointercancel", up);
      endResizing();
      try {
        localStorage.setItem(w.key, String(el.offsetWidth));
      } catch {
        /* not remembered */
      }
      w.onResized?.();
    };
    grip.addEventListener("pointermove", move);
    grip.addEventListener("pointerup", up);
    grip.addEventListener("pointercancel", up);
  });
  el.prepend(grip);
}
