// How many lines some text will take, without putting it on the page: for a
// list that must know how tall each of thousands of rows is before it makes
// any (pick-list.ts).

let pen: CanvasRenderingContext2D | null | undefined;
let font = "";
/** Widths measured, by text, in the font as it is. */
const widths = new Map<string, number>();
const KEEP = 20_000;

/** No letter of the interface's fonts is much wider than this (in ems), so
 *  most names fit without being measured. */
const WIDEST = 1.1;

/** Fonts arrive after the first frame: what was measured before is wrong. */
if (typeof document !== "undefined") void document.fonts?.ready.then(() => widths.clear());

function widthOf(text: string, size: number): number {
  const now = `500 ${size}px ${getComputedStyle(document.documentElement).getPropertyValue("--font-ui") || "sans-serif"}`;
  if (pen === undefined) pen = document.createElement("canvas").getContext("2d");
  if (!pen) return 0;
  if (now !== font) {
    pen.font = font = now;
    widths.clear();
  }
  let w = widths.get(text);
  if (w === undefined) {
    if (widths.size >= KEEP) widths.clear();
    widths.set(text, (w = pen.measureText(text).width));
  }
  return w;
}

/** Lines `text` takes in the interface's font at `size` px, in `width` px,
 *  but no more than `most`. (Measured at the weight of a chosen row, the
 *  widest it is drawn in. No width yet: one.) */
export function linesOf(text: string, width: number, size: number, most: number): number {
  if (width <= 0 || text.length * size * WIDEST <= width) return 1;
  return Math.min(most, Math.max(1, Math.ceil(widthOf(text, size) / width)));
}
