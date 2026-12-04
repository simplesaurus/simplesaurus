// The two sides of the open document: attachments on the left; a source,
// the citations list or version history on the right. One panel a side;
// opening one closes what was there (running its own clean-up). The corner
// buttons follow along through onPanelsChange.

import { layoutNow, onLayout, refused, send } from "./layout-driver";
import type { LeftPanel, RightPanel } from "./layout/layout";

export type Side = "left" | "right";
type Panel = LeftPanel | RightPanel;

// Which panel is on each side is the layout's to say (layout-driver.ts):
// opening and closing one asks the machine, and the panels drawn follow
// the layout. So a panel goes when the layout says it has (the document
// was left, another took its side) with nothing here told to close it.
const open: Record<Side, { el: HTMLElement; panel: Panel; onClose?: () => void } | null> = { left: null, right: null };
const watchers = new Set<() => void>();
const changed = () => watchers.forEach((f) => f());

/** Told whenever a panel opens or closes. Returns the unsubscribe. */
export const onPanelsChange = (f: () => void) => (watchers.add(f), () => void watchers.delete(f));

/** The panel on `side`, if it has class `cls` (or any, with no `cls`). */
export const panelOn = (side: Side, cls?: string) => {
  const el = open[side]?.el;
  return el && (!cls || el.classList.contains(cls)) ? el : null;
};

/** The panel the layout has on `side` now. */
function panelNow(side: Side): Panel | null {
  const screen = layoutNow().screen;
  if (screen.kind === "guestDocument") return side === "right" ? screen.right : null;
  if (screen.kind !== "document") return null;
  if (side === "right") return screen.right;
  return screen.place === "outside" ? null : screen.left;
}

export function closePanel(side: Side) {
  if (open[side]) send({ kind: "closePanel", side });
}

export function closeAllPanels() {
  closePanel("left");
  closePanel("right");
}

/** The layout no longer has the panel drawn on `side`: its drawing goes. */
function remove(side: Side) {
  const o = open[side];
  if (!o) return;
  open[side] = null;
  o.el.remove();
  if (side === "right") document.querySelector(".editor-page")?.classList.remove("with-source");
  o.onClose?.();
  changed();
}
onLayout(() => {
  for (const side of ["left", "right"] as const) if (open[side] && open[side].panel !== panelNow(side)) remove(side);
});

/** Show `el` on `side` of the document, as the layout's panel `panel`,
 *  in place of what that side showed. False if the layout has no place
 *  for it (no document is open, or a window is on top). With `width`, it
 *  remembers its width (under `width.key`) and gets a grip on its inner
 *  edge to drag. */
export function openPanel(
  side: Side,
  el: HTMLElement,
  panel: Panel,
  opts: { onClose?: () => void; width?: { key: string; min: number; onResized?: () => void } } = {},
): boolean {
  const body = document.querySelector<HTMLElement>(".editor-body");
  if (!body) return false;
  // (Closed first, so the same panel asked for again is drawn again.)
  closePanel(side);
  send({ kind: "openPanel", panel });
  if (panelNow(side) !== panel || open[side]) {
    refused(`panel ${panel.kind}`);
    return false;
  }
  open[side] = { el, panel, onClose: opts.onClose };
  if (side === "left") body.prepend(el);
  else {
    body.append(el);
    body.closest(".editor-page")?.classList.add("with-source");
  }
  if (opts.width) resizable(side, el, body, opts.width);
  // Over the document for its first frame, then beside it: the document
  // fitting the narrower space (in a long one, a moment's work) comes after
  // the panel is on screen.
  el.classList.add("arriving");
  requestAnimationFrame(() => setTimeout(() => el.classList.remove("arriving")));
  changed();
  return true;
}

function resizable(side: Side, el: HTMLElement, body: HTMLElement, w: { key: string; min: number; onResized?: () => void }) {
  try {
    const saved = Number(localStorage.getItem(w.key));
    if (saved) el.style.width = `${saved}px`;
  } catch {
    /* no storage: the default width */
  }
  const grip = document.createElement("div");
  grip.className = side === "left" ? "attach-grip" : "source-grip";
  grip.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = el.offsetWidth;
    const max = body.clientWidth - 360;
    el.classList.add("resizing");
    const move = (m: MouseEvent) => {
      const dx = side === "left" ? m.clientX - startX : startX - m.clientX;
      el.style.width = `${Math.max(w.min, Math.min(max, start + dx))}px`;
    };
    const up = () => {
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
