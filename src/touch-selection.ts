// Selecting text with a finger, on Linux: a long press selects the word
// under it, with a handle at each end to drag. WebKitGTK, which draws the
// app there, has neither. Windows, Macs and the browsers guests use have
// their own.
//
// Whether a selection was made with a finger is known from the last press:
// `pointerType` says "touch". But WebKitGTK follows a tap, and a long press,
// with a mouse's press of its own, so one that comes while a finger is down
// or just after is the finger's (`finger`).
//
// The handles are beside the pages, not in the document (as the minimap is),
// so drawing them changes nothing the editor watches.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { wordAt } from "./review/model";

/** Whether this is a web engine that draws no handles: WebKit on Linux. */
export const drawsNone = (agent: string) => /Linux/.test(agent) && /AppleWebKit/.test(agent) && !/Android|Chrom(e|ium)/.test(agent);

/** A mouse's press this long after a finger lifted (ms) is the tap's own. */
const TAP = 500;
/** How near the top or bottom of the pages a drag scrolls them (px). */
const EDGE = 48;
/** How fast, at the very edge (px a second), however slowly it is drawn. */
const SPEED = 900;

/** Tells whether the last press was a finger's. */
export class Finger {
  private down = new Set<number>();
  private lifted = -Infinity;
  last = false;
  pressed(e: { pointerId: number; pointerType: string; timeStamp: number }) {
    if (e.pointerType === "touch") this.down.add(e.pointerId);
    this.last = e.pointerType === "touch" || this.down.size > 0 || e.timeStamp - this.lifted < TAP;
  }
  up(e: { pointerId: number; pointerType: string; timeStamp: number }) {
    if (e.pointerType !== "touch") return;
    this.down.delete(e.pointerId);
    this.lifted = e.timeStamp;
  }
}

/** The selection as it is once the end being dragged is at `pos`: never
 *  empty, so the handles can't be lost under the finger. Null: no change. */
export function dragged(view: EditorView, fixed: number, pos: number): TextSelection | null {
  if (pos === fixed) return null;
  const { doc } = view.state;
  const next = TextSelection.between(doc.resolve(fixed), doc.resolve(pos));
  return next instanceof TextSelection && !next.empty ? next : null;
}

/** Select it, in a document that can't be edited too (there the editor
 *  leaves the page's own selection alone). */
function select(view: EditorView, sel: TextSelection) {
  view.dispatch(view.state.tr.setSelection(sel).setMeta("addToHistory", false));
  if (view.editable) return void (view.hasFocus() || view.focus());
  const a = view.domAtPos(sel.anchor);
  const b = view.domAtPos(sel.head);
  document.getSelection()?.setBaseAndExtent(a.node, a.offset, b.node, b.offset);
}

class Handles {
  private readonly finger = new Finger();
  private readonly root: HTMLElement;
  private readonly host: HTMLElement;
  private readonly ends = [this.make("start"), this.make("end")] as const;
  private frame = 0;
  private scrolling = 0;
  private scrolledAt = 0;
  /** The end under the finger: what the other end is, where the finger is,
   *  and how far that is from the middle of the line it holds. */
  private drag: { id: number; fixed: number; x: number; y: number; dx: number; dy: number } | null = null;

  constructor(private view: EditorView) {
    this.root = view.dom.closest<HTMLElement>(".editor-root") ?? view.dom.parentElement!;
    this.host = this.root.parentElement ?? this.root;
    this.host.append(...this.ends);
    addEventListener("pointerdown", this.pressed, true);
    addEventListener("pointermove", this.move, true);
    addEventListener("pointerup", this.up, true);
    addEventListener("pointercancel", this.up, true);
    view.dom.addEventListener("contextmenu", this.longPress, true);
    document.addEventListener("selectionchange", this.schedule);
    this.root.addEventListener("scroll", this.schedule, { passive: true });
    addEventListener("resize", this.schedule);
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    cancelAnimationFrame(this.scrolling);
    removeEventListener("pointerdown", this.pressed, true);
    removeEventListener("pointermove", this.move, true);
    removeEventListener("pointerup", this.up, true);
    removeEventListener("pointercancel", this.up, true);
    this.view.dom.removeEventListener("contextmenu", this.longPress, true);
    document.removeEventListener("selectionchange", this.schedule);
    this.root.removeEventListener("scroll", this.schedule);
    removeEventListener("resize", this.schedule);
    for (const h of this.ends) h.remove();
  }

  private make(end: "start" | "end") {
    const h = document.createElement("div");
    h.className = `touch-handle ${end}`;
    // The keyboard selects with Shift and the arrows.
    h.setAttribute("aria-hidden", "true");
    h.hidden = true;
    h.addEventListener("pointerdown", (e) => this.take(e, end));
    // The pages don't scroll under it, nor is it a click on the text behind.
    h.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });
    for (const k of ["mousedown", "contextmenu"]) h.addEventListener(k, (e) => (e.preventDefault(), e.stopPropagation()));
    return h;
  }

  schedule = () => {
    this.frame ||= requestAnimationFrame(() => {
      this.frame = 0;
      this.draw();
    });
  };

  private draw() {
    if (this.view.isDestroyed) return;
    const sel = this.view.state.selection;
    const shown = this.finger.last && sel instanceof TextSelection && !sel.empty && !document.getSelection()?.isCollapsed;
    const pages = this.root.getBoundingClientRect();
    const host = this.host.getBoundingClientRect();
    this.ends.forEach((h, i) => {
      if (!shown) return void (h.hidden = true);
      const at = this.view.coordsAtPos(i ? sel.to : sel.from, i ? -1 : 1);
      // Scrolled away: not over the bar at the top.
      h.hidden = at.bottom < pages.top || at.bottom > pages.bottom;
      h.style.left = `${at.left - host.left}px`;
      h.style.top = `${at.bottom - host.top}px`;
    });
  }

  private pressed = (e: PointerEvent) => {
    this.finger.pressed(e);
    this.schedule();
  };

  private take(e: PointerEvent, end: "start" | "end") {
    if (this.drag) return;
    e.preventDefault();
    e.stopPropagation();
    const { from, to } = this.view.state.selection;
    const at = this.view.coordsAtPos(end === "start" ? from : to, end === "start" ? 1 : -1);
    this.drag = { id: e.pointerId, fixed: end === "start" ? to : from, x: e.clientX, y: e.clientY, dx: at.left - e.clientX, dy: (at.top + at.bottom) / 2 - e.clientY };
    this.host.classList.add("selecting-by-touch");
  }

  private move = (e: PointerEvent) => {
    const d = this.drag;
    if (e.pointerId !== d?.id) return;
    e.preventDefault();
    d.x = e.clientX;
    d.y = e.clientY;
    this.extend();
    if (this.scrolling) return;
    this.scrolledAt = performance.now();
    this.scrolling = requestAnimationFrame(this.scroll);
  };

  private extend() {
    const d = this.drag;
    if (!d) return;
    const pages = this.root.getBoundingClientRect();
    const text = this.view.dom.getBoundingClientRect();
    const within = (v: number, a: number, b: number) => Math.min(Math.max(v, a), b);
    const at = this.view.posAtCoords({ left: within(d.x + d.dx, text.left + 1, text.right - 1), top: within(d.y + d.dy, pages.top + 1, pages.bottom - 1) });
    const next = at && dragged(this.view, d.fixed, at.pos);
    if (next && !next.eq(this.view.state.selection)) select(this.view, next);
    this.schedule();
  }

  /** Held near the top or bottom, it goes on through the document. */
  private scroll = () => {
    this.scrolling = 0;
    const d = this.drag;
    if (!d) return;
    const { top, bottom } = this.root.getBoundingClientRect();
    const past = Math.min(0, d.y - top - EDGE) + Math.max(0, d.y - bottom + EDGE);
    if (!past) return;
    const was = this.root.scrollTop;
    const now = performance.now();
    const step = (Math.max(-1, Math.min(1, past / EDGE)) * SPEED * Math.min(100, now - this.scrolledAt)) / 1000;
    // (Less than a pixel may be no movement: left for the next frame.)
    if (Math.abs(step) >= 1) {
      this.scrolledAt = now;
      this.root.scrollTop += step;
      if (this.root.scrollTop === was) return;
      this.extend();
    }
    this.scrolling = requestAnimationFrame(this.scroll);
  };

  private up = (e: PointerEvent) => {
    this.finger.up(e);
    if (e.pointerId !== this.drag?.id) return;
    this.drag = null;
    this.host.classList.remove("selecting-by-touch");
    this.schedule();
  };

  /** A long press (it comes as a right click): on text that isn't selected,
   *  selects the word. On the selection it is the menu's, as ever. */
  private longPress = (e: MouseEvent) => {
    if (!this.finger.last) return;
    const on = e.target instanceof Element ? e.target : null;
    if (!on || on instanceof HTMLImageElement || on.closest("[contenteditable=false]") !== this.view.dom.closest("[contenteditable=false]")) return;
    const pos = this.view.posAtCoords({ left: e.clientX, top: e.clientY })?.pos;
    const { from, to, empty } = this.view.state.selection;
    if (pos === undefined || (!empty && pos >= from && pos <= to)) return;
    const $at = this.view.state.doc.resolve(pos);
    const word = $at.parent.isTextblock ? wordAt($at.parent, $at.parentOffset) : null;
    if (!word) return;
    e.preventDefault();
    e.stopPropagation();
    select(this.view, TextSelection.create(this.view.state.doc, $at.start() + word[0], $at.start() + word[1]));
    this.schedule();
  };
}

export const touchSelection = (none = drawsNone(navigator.userAgent)) =>
  $prose(
    () =>
      new Plugin({
        key: new PluginKey("touch-selection"),
        ...(none
          ? {
              view(view) {
                const handles = new Handles(view);
                return { update: handles.schedule, destroy: () => handles.destroy() };
              },
            }
          : {}),
      }),
  );
