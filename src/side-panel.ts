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
  return slot === "files" ? screen.files : screen.left;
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
 *  of the middle of the room they leave: by up to half their width, so it
 *  stays near where it was in the window, and never closer to them than
 *  GAP. It is moved as drawn (`--doc-nudge`, style.css), so no line of the
 *  text wraps differently. Measured again whenever the panels, the window
 *  or the page change size. */
function nudge() {
  if (typeof document === "undefined") return;
  const center = document.querySelector<HTMLElement>(".editor-body > .editor-center");
  const page = center?.querySelector(".ProseMirror") ?? null;
  if (resized && (center !== watched.center || page !== watched.page)) {
    resized.disconnect();
    if (center) resized.observe(center);
    if (page) resized.observe(page);
    watched = { center, page };
  }
  // Not while a panel's edge is dragged: the document is held (resizable).
  if (!center || center.closest(".panel-resizing")) return;
  const shown = SLOTS.filter((slot) => open[slot]?.el.isConnected && !open[slot]!.el.classList.contains("arriving"));
  const left = shown.filter((slot) => drawnSide(slot) === "left");
  const was = parseFloat(center.style.getPropertyValue("--doc-nudge")) || 0;
  let by = 0;
  if (page && left.length && left.length === shown.length) {
    // The room left of the page as it would be without a nudge.
    const room = page.getBoundingClientRect().left - center.getBoundingClientRect().left + was;
    const width = left.reduce((sum, slot) => sum + open[slot]!.el.offsetWidth, 0);
    by = Math.round(Math.max(0, Math.min(width / 2, room - GAP)));
  }
  if (Math.abs(by - was) >= 1) center.style.setProperty("--doc-nudge", `${by}px`);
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
  grip.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = el.offsetWidth;
    const max = body.clientWidth - 360;
    const onLeft = drawnSide(slot) === "left";
    el.classList.add("resizing");
    // While the edge is dragged the document keeps its width, and the panel
    // slides over it or away from it: a new width for the document is a new
    // layout of all of it (and in page layouts, of its pages), far too slow
    // to do at every move. It takes its new width once, when let go.
    const held = body.querySelector<HTMLElement>(".editor-center > .editor-root");
    if (held) {
      held.style.flex = "none";
      held.style.width = `${held.offsetWidth}px`;
      body.classList.add("panel-resizing");
    }
    // One new width a frame, however many moves arrive in it.
    let x = startX;
    let frame = 0;
    const apply = () => {
      frame = 0;
      const dx = onLeft ? x - startX : startX - x;
      el.style.width = `${Math.max(w.min, Math.min(max, start + dx))}px`;
    };
    const move = (m: MouseEvent) => {
      x = m.clientX;
      if (!frame) frame = requestAnimationFrame(apply);
    };
    const up = () => {
      if (frame) cancelAnimationFrame(frame);
      apply();
      if (held) {
        held.style.flex = "";
        held.style.width = "";
        body.classList.remove("panel-resizing");
      }
      nudge();
      el.classList.remove("resizing");
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      try {
        localStorage.setItem(w.key, String(el.offsetWidth));
      } catch {
        /* not remembered */
      }
      w.onResized?.();
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });
  el.prepend(grip);
}
