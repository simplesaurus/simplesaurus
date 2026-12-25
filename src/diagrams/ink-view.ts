// Where the paper is in the Drawing window: moved and zoomed by two
// fingers, a mouse or the buttons. A point of the paper is on screen at
// (its x × k + x, its y × k + y). No DOM here, so it can be tested alone.

export interface InkView {
  x: number;
  y: number;
  k: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Spot {
  x: number;
  y: number;
}

/** Zoom limits, as times the size that fits the window. */
const LEAST = 0.5;
const MOST = 12;
/** Space left round the paper when it fits, and how much of it always
 *  stays in the window when moved. */
const MARGIN = 12;
const KEPT = 48;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

const fitScale = (box: Size, paper: Size) => Math.max(0.01, Math.min((box.width - 2 * MARGIN) / paper.width, (box.height - 2 * MARGIN) / paper.height));

/** The whole paper, in the middle of the window. */
export function fit(box: Size, paper: Size): InkView {
  const k = fitScale(box, paper);
  return { k, x: (box.width - paper.width * k) / 2, y: (box.height - paper.height * k) / 2 };
}

/** Some of the paper stays in the window, so it can't be lost. */
export function held(view: InkView, box: Size, paper: Size): InkView {
  const base = fitScale(box, paper);
  const k = clamp(view.k, base * LEAST, base * MOST);
  const keep = (at: number, room: number, long: number) => {
    const kept = Math.min(KEPT, long, room);
    return clamp(at, kept - long, room - kept);
  };
  return { k, x: keep(view.x, box.width, paper.width * k), y: keep(view.y, box.height, paper.height * k) };
}

export const toPaper = (view: InkView, at: Spot): Spot => ({ x: (at.x - view.x) / view.k, y: (at.y - view.y) / view.k });

export const moved = (view: InkView, dx: number, dy: number): InkView => ({ ...view, x: view.x + dx, y: view.y + dy });

/** Zoomed `by` times about `at`: what is under it stays under it. */
export function zoomed(view: InkView, at: Spot, by: number, box: Size, paper: Size): InkView {
  const base = fitScale(box, paper);
  const k = clamp(view.k * by, base * LEAST, base * MOST);
  const p = toPaper(view, at);
  return { k, x: at.x - p.x * k, y: at.y - p.y * k };
}

/** Two fingers that went from `was` to `now`: the paper under them goes
 *  with them, moved and zoomed at once. */
export function pinched(view: InkView, was: readonly [Spot, Spot], now: readonly [Spot, Spot], box: Size, paper: Size): InkView {
  const middle = ([a, b]: readonly [Spot, Spot]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const apart = ([a, b]: readonly [Spot, Spot]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const [from, to] = [middle(was), middle(now)];
  return zoomed(moved(view, to.x - from.x, to.y - from.y), to, apart(now) / apart(was), box, paper);
}
