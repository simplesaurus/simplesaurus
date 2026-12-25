// Where the paper is in the Drawing window: moved and zoomed by two
// fingers, a mouse or the buttons. The paper has no edges. A point of it is
// on screen at (its x × k + x, its y × k + y). No DOM here, so it can be
// tested alone.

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

export interface Area extends Spot, Size {}

/** Zoom limits: screen pixels for each unit of the drawing. */
const LEAST = 0.05;
const MOST = 6;
/** Space left round the ink when it is fitted to the window. */
const MARGIN = 24;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

/** Where drawing starts: a unit is a pixel, so a drawing as wide as the
 *  window is about as wide as a page's text (it is shown at half size). */
export const START: InkView = { x: 0, y: 0, k: 1 };

/** All of the ink, in the middle of the window, and never bigger than it
 *  was drawn. */
export function fit(box: Size, ink: Area): InkView {
  const k = clamp(Math.min(1, (box.width - 2 * MARGIN) / ink.width, (box.height - 2 * MARGIN) / ink.height), LEAST, 1);
  return { k, x: box.width / 2 - (ink.x + ink.width / 2) * k, y: box.height / 2 - (ink.y + ink.height / 2) * k };
}

export const toPaper = (view: InkView, at: Spot): Spot => ({ x: (at.x - view.x) / view.k, y: (at.y - view.y) / view.k });

export const moved = (view: InkView, dx: number, dy: number): InkView => ({ ...view, x: view.x + dx, y: view.y + dy });

/** Moved no further than keeps the page (at `page` on the paper) in sight.
 *  Up and down, any of it can be brought to where the hand is comfortable:
 *  its top goes down to near the window's bottom, and its bottom up to near
 *  the top. Sideways, one that fits is in the middle, and a wider one goes
 *  till its edge is at the window's middle. */
export function keptIn(view: InkView, box: Size, page: Area): InkView {
  const k = view.k;
  const wide = page.width * k;
  const left = -page.x * k;
  const top = -page.y * k;
  const x = wide <= box.width ? left + (box.width - wide) / 2 : clamp(view.x, left + box.width / 2 - wide, left + box.width / 2);
  return { k, x, y: clamp(view.y, top + box.height * 0.2 - page.height * k, top + box.height * 0.8) };
}

/** Zoomed `by` times about `at`: what is under it stays under it. */
export function zoomed(view: InkView, at: Spot, by: number): InkView {
  const k = clamp(view.k * by, LEAST, MOST);
  const p = toPaper(view, at);
  return { k, x: at.x - p.x * k, y: at.y - p.y * k };
}

/** Two fingers that went from `was` to `now`: the paper under them goes
 *  with them, moved and zoomed at once. */
export function pinched(view: InkView, was: readonly [Spot, Spot], now: readonly [Spot, Spot]): InkView {
  const middle = ([a, b]: readonly [Spot, Spot]) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
  const apart = ([a, b]: readonly [Spot, Spot]) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
  const [from, to] = [middle(was), middle(now)];
  return zoomed(moved(view, to.x - from.x, to.y - from.y), to, apart(now) / apart(was));
}
