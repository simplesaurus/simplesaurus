// Work for an idle moment: a little at a time, so it never holds the
// window up (thumbnails on the home page, the minimap's measuring).

export interface Deadline {
  /** Milliseconds left of this turn: stop, and ask for another, at 2 or so. */
  timeRemaining(): number;
}

/** How long one turn may run where the browser can't say (WebKit). */
const TURN_MS = 8;

const hasIdle = typeof requestIdleCallback === "function";

/** Run `f` in an idle moment, or after `timeout` ms at the latest. WebKit
 *  (Safari, and so WebKitGTK and macOS) has no requestIdleCallback: there
 *  `f` runs from a timer after `wait` ms, with a deadline that counts down
 *  on the clock. (It used to answer "8 ms left" for ever, so a loop that
 *  works "while there is time" did everything in one go: every thumbnail
 *  of the library in one task, just as the home page appeared.) */
export function whenIdle(f: (deadline: Deadline) => void, o: { timeout: number; wait?: number }, now: () => number = () => performance.now()): number {
  if (hasIdle) return requestIdleCallback(f, { timeout: o.timeout });
  return setTimeout(() => {
    const end = now() + TURN_MS;
    f({ timeRemaining: () => Math.max(0, end - now()) });
  }, o.wait ?? 0) as unknown as number;
}

export const cancelIdle = (id: number) => (hasIdle ? cancelIdleCallback(id) : clearTimeout(id));
