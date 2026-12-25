// Whether the person is using a finger or a mouse. A computer can have both
// (a tablet with a keyboard cover), so what it could do, which is all that
// `@media (hover)` and `(pointer)` say, doesn't tell: what was last used does.
//
// `pointerType` says "touch". But WebKitGTK follows a tap, and a long press,
// with a mouse's press of its own, so one that comes while a finger is down
// or just after is the finger's.

/** A mouse's press this long after a finger lifted (ms) is the tap's own. */
const TAP = 500;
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

/** Keeps `data-touch` on the page while a finger is what was last used, for
 *  the stylesheet: what waits for a pointer to rest on it can't then. */
export function watchFinger() {
  const finger = new Finger();
  const say = () => document.documentElement.toggleAttribute("data-touch", finger.last);
  // Once it has lifted: what it changes on the page mustn't move under it.
  const lifted = (e: PointerEvent) => {
    finger.up(e);
    say();
  };
  addEventListener("pointerdown", (e) => (finger.pressed(e), finger.last || say()), true);
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || !finger.last) return;
    finger.pressed(e);
    if (!finger.last) say();
  }, { capture: true, passive: true });
  addEventListener("pointerup", lifted, true);
  addEventListener("pointercancel", lifted, true);
}
