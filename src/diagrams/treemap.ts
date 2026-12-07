// Proportional rectangles (a treemap): one rectangle divided into a
// rectangle for each value, its area in proportion to the value, so parts
// of a whole compare at a glance. The source is the bar chart's:
// "Label: value" a line, a unit after the number kept ("Rust: 120 kloc").
//
// The drawing is on a grid of characters, so areas are as near as whole
// rows and columns allow, and a part too small to hold its name gets a
// letter with its name underneath. The exact values are written in it.

import { Canvas, strWidth } from "./canvas";
import { fmt, lines, splitValue } from "./charts";

export const TREEMAP_WIDTH = 64;
/** More parts than this are too small to tell apart: the smallest are
 *  drawn together as "Other". */
export const TREEMAP_PARTS = 12;
/** The least of the whole a part is drawn as, so it can be seen at all. */
const LEAST = 0.03;
/** A character is about twice as high as it is wide. */
const TALL = 2;

interface Part {
  label: string;
  value: number;
  /** The value as written, with its unit: "120 kloc". */
  text: string;
  /** Its share of the whole, 0 to 1. */
  share: number;
  /** The share it is drawn at (`LEAST` at least). */
  drawn: number;
}

/** A part's rectangle on the grid, its border included. */
interface Cell { part: Part; r: number; c: number; w: number; h: number }

/** The parts of the source, largest first, with the smallest gathered
 *  into "Other" past `TREEMAP_PARTS`. Values of zero or less have no area. */
export function treemapParts(src: string): Part[] {
  const rows = lines(src)
    .map(splitValue)
    .filter(([l, v]) => l && v !== null && v > 0)
    .map(([label, value, unit, written]) => ({ label, value: value!, unit, text: `${written}${unit ? ` ${unit}` : ""}` }))
    .sort((a, b) => b.value - a.value);
  if (rows.length > TREEMAP_PARTS) {
    const rest = rows.splice(TREEMAP_PARTS - 1);
    const sum = rest.reduce((n, r) => n + r.value, 0);
    const unit = rest.every((r) => r.unit === rest[0]!.unit) ? rest[0]!.unit : "";
    rows.push({ label: `Other (${rest.length})`, value: sum, unit, text: `${fmt(sum)}${unit ? ` ${unit}` : ""}` });
  }
  const total = rows.reduce((n, r) => n + r.value, 0);
  const parts = rows.map((r) => ({ label: r.label, value: r.value, text: r.text, share: r.value / total, drawn: Math.max(r.value / total, LEAST) }));
  return parts;
}

const sum = (ps: Part[]) => ps.reduce((n, p) => n + p.drawn, 0);

/** Divide the rectangle among `parts` (largest first): the parts are split
 *  into two groups as near equal as their order allows, the rectangle cut
 *  across its longer side in their proportion, and each half divided the
 *  same way. A rectangle too small to cut again holds the rest as one. */
function divide(parts: Part[], r: number, c: number, h: number, w: number, out: Cell[]) {
  if (parts.length === 1) return void out.push({ part: parts[0]!, r, c, w, h });
  const total = sum(parts);
  let k = 1;
  for (let i = 1, run = 0, best = Infinity; i < parts.length; i++) {
    run += parts[i - 1]!.drawn;
    if (Math.abs(run - total / 2) < best) [best, k] = [Math.abs(run - total / 2), i];
  }
  const [a, b] = [parts.slice(0, k), parts.slice(k)];
  const share = sum(a) / total;
  // Columns and rows inside the border, less the line between the halves;
  // each half keeps room for a letter (3 columns, or 1 row).
  const [cols, rows] = [w - 3, h - 3];
  const across = cols >= 6 && (w - 2 >= (h - 2) * TALL || rows < 2);
  if (across) {
    const left = Math.min(cols - 3, Math.max(3, Math.round(cols * share)));
    divide(a, r, c, h, left + 2, out);
    divide(b, r, c + left + 1, h, w - left - 1, out);
  } else if (rows >= 2) {
    const top = Math.min(rows - 1, Math.max(1, Math.round(rows * share)));
    divide(a, r, c, top + 2, w, out);
    divide(b, r + top + 1, c, h - top - 1, w, out);
  } else {
    // No room to cut: these parts share the rectangle, under one letter.
    const value = parts.reduce((n, p) => n + p.value, 0);
    out.push({ part: { label: parts.map((p) => p.label).join(", "), value, text: parts.map((p) => p.text).join(", "), share: parts.reduce((n, p) => n + p.share, 0), drawn: total }, r, c, w, h });
  }
}

const percent = (share: number) => `${share < 0.01 ? "<1" : Math.round(share * 100)}%`;
const letter = (i: number) => String.fromCharCode(97 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : "");

export function treemap(src: string): string {
  const parts = treemapParts(src);
  if (!parts.length) return "";
  const height = parts.length <= 4 ? 11 : parts.length <= 8 ? 15 : 19;
  const cells: Cell[] = [];
  divide(parts, 0, 0, height, TREEMAP_WIDTH, cells);
  const cv = new Canvas();
  const key: string[] = [];
  for (const { part, r, c, w, h } of cells) {
    cv.box(r, c, w, h);
    const [iw, ih] = [w - 2, h - 2];
    // With a space either side where there is room.
    const at = c + (iw >= strWidth(part.label) + 2 ? 2 : 1);
    const room = iw - (at - c - 1) * 2;
    const fits = (s: string) => strWidth(s) <= Math.max(room, iw - (at - c - 1));
    if (!fits(part.label)) {
      const name = letter(key.length);
      key.push(`${name}  ${part.label}: ${part.text} (${percent(part.share)})`);
      cv.put(r + 1 + Math.floor((ih - 1) / 2), c + 1 + Math.floor((iw - strWidth(name)) / 2), name);
      continue;
    }
    const both = `${part.text} (${percent(part.share)})`;
    const under = ih >= 2 ? [both, part.text, percent(part.share)].find(fits) : undefined;
    const beside = [`${part.label}: ${both}`, `${part.label}: ${part.text}`].find(fits);
    if (under !== undefined) {
      const top = r + 1 + Math.floor((ih - 2) / 2);
      cv.put(top, at, part.label);
      cv.put(top + 1, at, under);
    } else if (beside !== undefined) cv.put(r + 1 + Math.floor((ih - 1) / 2), at, beside);
    else {
      // The name alone fits: its value goes underneath the drawing.
      cv.put(r + 1 + Math.floor((ih - 1) / 2), at, part.label);
      key.push(`${part.label}: ${both}`);
    }
  }
  return cv.render() + (key.length ? `\n\n${key.join("\n")}` : "");
}

export function treemapWarnings(src: string): string[] {
  const out: string[] = [];
  const rows = lines(src).map((l) => [l, ...splitValue(l)] as const);
  for (const [l, label, v] of rows) {
    if (v === null) out.push(`“${l}” has no value: write it as “Label: 42”.`);
    else if (!label) out.push(`A part with the value ${v} has no label.`);
    else if (v <= 0) out.push(`“${label}” is ${v}; a part's area is its value, so it isn't drawn.`);
  }
  const good = rows.filter(([, label, v]) => label && v !== null && v > 0);
  const units = [...new Set(good.map(([, , , unit]) => unit))];
  if (units.length > 1) out.push(`The parts have different units (${units.map((u) => u || "none").join(", ")}), and are sized by their numbers alone: give them all the same unit.`);
  if (good.length > TREEMAP_PARTS) out.push(`There are ${good.length} parts; the ${good.length - TREEMAP_PARTS + 1} smallest are drawn together as “Other”.`);
  const parts = treemapParts(src);
  const small = parts.filter((p) => p.share < LEAST);
  if (small.length) out.push(`${small.map((p) => `“${p.label}”`).join(", ")} ${small.length === 1 ? "is" : "are"} under ${Math.round(LEAST * 100)}% of the whole, and drawn a little larger than that so ${small.length === 1 ? "it" : "they"} can be seen.`);
  return out;
}
