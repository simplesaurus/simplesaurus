// Charts as text, like the diagrams: a small source language, and art that
// lines up in any monospace font, so the chart reads in any Markdown viewer.
//
//   bar:   one bar per line, "Label: value" (a unit after the number is kept:
//          "Postgres: 120 ms"). Bars are drawn with eighth blocks.
//   line:  "x: 1, 2, 4, 8" for the x values, then one series per line,
//          "Name: y1, y2, y3, y4". Several series share the axes; each has its
//          own marker, listed under the chart.

import { strWidth } from "./canvas";

const lines = (src: string) =>
  src
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

/** "Label: value rest" -> [label, value, rest]. */
function splitValue(line: string): [string, number | null, string] {
  const i = line.lastIndexOf(":");
  if (i < 0) return [line, null, ""];
  const label = line.slice(0, i).trim();
  const m = /^\s*(-?\d+(?:[.,]\d+)?)\s*(.*)$/.exec(line.slice(i + 1));
  return m ? [label, Number(m[1].replace(",", ".")), m[2].trim()] : [label, null, ""];
}

const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - strWidth(s)));
const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

// --------------------------------------------------------------------- bar

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
export const BAR_WIDTH = 40;

export function barChart(src: string): string {
  const rows = lines(src).map(splitValue).filter(([l, v]) => l && v !== null) as [string, number, string][];
  if (!rows.length) return "";
  const max = Math.max(...rows.map(([, v]) => Math.max(0, v)));
  const labelW = Math.max(...rows.map(([l]) => strWidth(l)));
  return rows
    .map(([label, v, unit]) => {
      const eighths = max > 0 ? Math.round((Math.max(0, v) / max) * BAR_WIDTH * 8) : 0;
      const bar = "█".repeat(Math.floor(eighths / 8)) + EIGHTHS[eighths % 8];
      return `${pad(label, labelW)} │${pad(bar, BAR_WIDTH)} ${fmt(v)}${unit ? ` ${unit}` : ""}`.trimEnd();
    })
    .join("\n");
}

export function barWarnings(src: string): string[] {
  const out: string[] = [];
  for (const l of lines(src)) {
    const [label, v] = splitValue(l);
    if (v === null) out.push(`“${l}” has no value: write it as “Label: 42”.`);
    else if (!label) out.push(`A bar with the value ${v} has no label.`);
    else if (v < 0) out.push(`“${label}” is negative (${v}); bars start at zero, so it is drawn empty.`);
  }
  return out;
}

// -------------------------------------------------------------------- line

const MARKERS = ["●", "○", "◆", "▲", "■", "✕"];
const SHARED = "◉";

// The lines between points: one unbroken line a series, flat runs, climbs
// and rounded turns, in a style of its own (light, heavy, double, dashed),
// so two series stay apart where they cross even without colour. Pieces
// are joins of up (1), down (2), left (4) and right (8).
const [UP, DOWN, LEFT, RIGHT] = [1, 2, 4, 8];
const STYLES: Record<number, string>[] = [
  { [LEFT | RIGHT]: "─", [UP | DOWN]: "│", [DOWN | RIGHT]: "╭", [DOWN | LEFT]: "╮", [UP | RIGHT]: "╰", [UP | LEFT]: "╯" },
  { [LEFT | RIGHT]: "━", [UP | DOWN]: "┃", [DOWN | RIGHT]: "┏", [DOWN | LEFT]: "┓", [UP | RIGHT]: "┗", [UP | LEFT]: "┛" },
  { [LEFT | RIGHT]: "═", [UP | DOWN]: "║", [DOWN | RIGHT]: "╔", [DOWN | LEFT]: "╗", [UP | RIGHT]: "╚", [UP | LEFT]: "╝" },
  { [LEFT | RIGHT]: "╌", [UP | DOWN]: "╎", [DOWN | RIGHT]: "╭", [DOWN | LEFT]: "╮", [UP | RIGHT]: "╰", [UP | LEFT]: "╯" },
];
/** A piece with only one end (where a line starts or stops): a flat one. */
const piece = (style: Record<number, string>, bits: number) =>
  style[bits] ?? (bits & (UP | DOWN) && !(bits & (LEFT | RIGHT)) ? style[UP | DOWN] : style[LEFT | RIGHT]);
export const LINE_HEIGHT = 12;

interface LineData { xs: string[]; series: { name: string; ys: (number | null)[] }[] }

function parseLine(src: string): LineData {
  const data: LineData = { xs: [], series: [] };
  for (const l of lines(src)) {
    const i = l.indexOf(":");
    if (i < 0) continue;
    const name = l.slice(0, i).trim();
    const vals = l.slice(i + 1).split(/[,;]|\s{2,}|\t/).map((v) => v.trim()).filter((v) => v !== "");
    if (/^x$/i.test(name)) data.xs = vals;
    else data.series.push({ name, ys: vals.map((v) => (/^-?\d+(?:\.\d+)?$/.test(v) ? Number(v) : null)) });
  }
  if (!data.xs.length && data.series.length) data.xs = data.series[0].ys.map((_, i) => String(i + 1));
  return data;
}

/** A tidy axis maximum: 1, 2, 2.5 or 5 times a power of ten. */
function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

export function lineChart(src: string): string {
  const { xs, series } = parseLine(src);
  if (!series.length || !xs.length) return "";
  const all = series.flatMap((s) => s.ys.filter((y): y is number => y !== null));
  if (!all.length) return "";
  // From zero, unless the values are far enough from it that zero would
  // leave most of the chart empty: then from a round number below them.
  const [min, max] = [Math.min(...all), Math.max(...all)];
  const unit = 10 ** Math.floor(Math.log10(Math.max(max - min, Number.EPSILON)));
  const lo = min > 0 && min > (max - min) / 2 ? Math.floor(min / unit) * unit : Math.min(0, min);
  const hi = niceMax(max - lo) + lo;
  const H = LINE_HEIGHT;
  // About 48 columns wide, and room for every x label.
  const step = Math.max(3, Math.floor(48 / Math.max(1, xs.length - 1)), ...xs.map((x) => strWidth(x) + 1));
  const W = (xs.length - 1) * step + 1;
  const grid: string[][] = Array.from({ length: H }, () => Array(W).fill(" "));
  const rowOf = (y: number) => H - 1 - Math.round(((y - lo) / (hi - lo)) * (H - 1));

  // Lines first, every series (the first over the others), then the
  // markers on top.
  [...series.entries()].reverse().forEach(([si, s]) => {
    const bits = new Map<number, number>();
    const join = (r: number, c: number, b: number) => bits.set(r * W + c, (bits.get(r * W + c) ?? 0) | b);
    for (let i = 0; i + 1 < xs.length; i++) {
      const a = s.ys[i];
      const b = s.ys[i + 1];
      if (a === null || a === undefined || b === null || b === undefined) continue;
      // Column by column: right along its row, and where the next column's
      // row differs, up or down in that column to it.
      for (let c = 0; c < step; c++) {
        const [r0, r1] = [rowOf(a + ((b - a) * c) / step), rowOf(a + ((b - a) * (c + 1)) / step)];
        const x = i * step + c;
        join(r0, x, RIGHT);
        join(r0, x + 1, LEFT);
        if (r1 !== r0) {
          const dir = r1 > r0 ? DOWN : UP;
          join(r0, x + 1, dir);
          for (let r = r0 + (r1 > r0 ? 1 : -1); r !== r1; r += r1 > r0 ? 1 : -1) join(r, x + 1, UP | DOWN);
          join(r1, x + 1, dir === DOWN ? UP : DOWN);
        }
        // The line goes on from the row it reached.
        if (c + 1 < step) join(r1, x + 1, RIGHT);
      }
    }
    const style = STYLES[si % STYLES.length];
    // The first series is drawn last, on top: it's usually the one the
    // chart is about.
    for (const [k, b] of bits) if (grid[Math.floor(k / W)][k % W] === " " || si === 0) grid[Math.floor(k / W)][k % W] = piece(style, b);
  });
  series.forEach((s, si) => {
    const mark = MARKERS[si % MARKERS.length];
    s.ys.forEach((y, i) => {
      if (y === null || i >= xs.length) return;
      const here = grid[rowOf(y)][i * step];
      // Two series on the same point: one combined marker.
      grid[rowOf(y)][i * step] = MARKERS.includes(here) && here !== mark ? SHARED : mark;
    });
  });

  // The middle tick on the row a point at its value is drawn on.
  const ticks = new Map([[0, fmt(hi)], [rowOf((hi + lo) / 2), fmt((hi + lo) / 2)], [H - 1, fmt(lo)]]);
  const yW = Math.max(...[...ticks.values()].map((t) => t.length));
  const out = grid.map((row, r) => `${(ticks.get(r) ?? "").padStart(yW)} ${ticks.has(r) ? "┤" : "│"}${row.join("")}`.trimEnd());
  const axis = Array(W).fill("─");
  xs.forEach((_, i) => (axis[i * step] = "┬"));
  out.push(`${" ".repeat(yW)} └${axis.join("")}`);
  let labels = "";
  xs.forEach((x, i) => {
    const at = i * step - Math.floor(strWidth(x) / 2);
    labels = pad(labels, Math.max(at, strWidth(labels) + (labels ? 1 : 0))) + x;
  });
  out.push(`${" ".repeat(yW + 2)}${labels}`.trimEnd());
  if (series.length > 1 || series[0].name) {
    const shared = grid.some((r) => r.includes(SHARED)) ? `   ${SHARED} more than one` : "";
    out.push("", `${" ".repeat(yW + 2)}${series.map((s, i) => `${MARKERS[i % MARKERS.length]}${STYLES[i % STYLES.length][LEFT | RIGHT].repeat(2)} ${s.name}`).join("   ")}${shared}`);
  }
  return out.join("\n");
}

export function lineWarnings(src: string): string[] {
  const { xs, series } = parseLine(src);
  const out: string[] = [];
  if (!series.length) out.push("No series: add a line like “Speedup: 1, 1.9, 3.5”.");
  for (const s of series) {
    if (s.ys.length !== xs.length) out.push(`“${s.name}” has ${s.ys.length} values for ${xs.length} x values.`);
    if (s.ys.some((y) => y === null)) out.push(`“${s.name}” has a value that isn't a number.`);
  }
  if (series.length > MARKERS.length) out.push(`More than ${MARKERS.length} series share markers; consider splitting the chart.`);
  return out;
}

export const _internal = { parseLine, niceMax };
