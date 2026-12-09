// Charts as text, like the diagrams: a small source language, and art that
// lines up in any monospace font, so the chart reads in any Markdown viewer.
//
//   bar:   one bar per line, "Label: value" (a unit after the number is kept:
//          "Postgres: 120 ms"). Bars are drawn with eighth blocks.
//   line:  "x: 1, 2, 4, 8" for the x values, then one series per line,
//          "Name: y1, y2, y3, y4". Several series share the axes; each has its
//          own marker, listed under the chart.
//   heatmap: the line chart's source, drawn as a grid: a row for each
//          series, a column for each x value, and a shade for each number.

import { strWidth } from "./canvas";

export const lines = (src: string) =>
  src
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));

/** A number as people write one: 1,000 and 1_000 (thousands), 1.5 and
 *  1,5 (decimals), 1e6. The value, and the text it was written as. */
const NUMBER = /^-?(?:\d{1,3}(?:[,_]\d{3})+|\d+)(?:[.,]\d+)?(?:e[+-]?\d+)?(?![\d.,_])/i;
function readNumber(s: string): [number, string] | null {
  const m = NUMBER.exec(s.trim());
  if (!m) return null;
  const grouped = /^-?\d{1,3}(?:[,_]\d{3})+/.exec(m[0]);
  const whole = grouped ? grouped[0].replace(/[,_]/g, "") + m[0].slice(grouped[0].length) : m[0];
  return [Number(whole.replace(",", ".")), m[0]];
}

/** "Label: value rest" -> [label, value, rest, the value as written]. */
export function splitValue(line: string): [string, number | null, string, string] {
  const i = line.lastIndexOf(":");
  if (i < 0) return [line, null, "", ""];
  const label = line.slice(0, i).trim();
  const after = line.slice(i + 1).trim();
  const n = readNumber(after);
  return n ? [label, n[0], after.slice(n[1].length).trim(), n[1]] : [label, null, "", ""];
}

const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - strWidth(s)));
export const fmt = (n: number) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

// --------------------------------------------------------------------- bar

const EIGHTHS = ["", "▏", "▎", "▍", "▌", "▋", "▊", "▉"];
export const BAR_WIDTH = 40;

export function barChart(src: string): string {
  const rows = lines(src).map(splitValue).filter(([l, v]) => l && v !== null) as [string, number, string, string][];
  if (!rows.length) return "";
  const max = Math.max(...rows.map(([, v]) => Math.max(0, v)));
  const labelW = Math.max(...rows.map(([l]) => strWidth(l)));
  return rows
    .map(([label, v, unit, written]) => {
      // A value above zero is never drawn as nothing: at least a sliver
      // (▏), so the drawing doesn't say "none" where the number says some.
      const eighths = max > 0 && v > 0 ? Math.max(1, Math.round((v / max) * BAR_WIDTH * 8)) : 0;
      const bar = "█".repeat(Math.floor(eighths / 8)) + EIGHTHS[eighths % 8];
      // The value as it was written: 0.001 stays 0.001, 1,000 stays 1,000.
      return `${pad(label, labelW)} │${pad(bar, BAR_WIDTH)} ${written}${unit ? ` ${unit}` : ""}`.trimEnd();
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
  const units = [...new Set(lines(src).map(splitValue).filter(([, v]) => v !== null).map(([, , unit]) => unit))];
  if (units.length > 1) out.push(`The bars have different units (${units.map((u) => u || "none").join(", ")}), and are drawn by their numbers alone: give them all the same unit.`);
  return out;
}

// ---------------------------------------------------------------- progress

export const PROGRESS_WIDTH = 20;

interface Progress {
  label: string;
  /** How far along, 0 to 1 (not clamped), or null when there's no value. */
  done: number | null;
  /** The value as written, with any words after it: "3/5 tasks". */
  text: string;
  how: "percent" | "fraction" | "number" | "none";
}

/** "Label: 60%", "Label: 3/5", "Label: 3 of 5 tasks". */
function splitProgress(line: string): Progress {
  const i = line.lastIndexOf(":");
  if (i < 0) return { label: line, done: null, text: "", how: "none" };
  const label = line.slice(0, i).trim();
  const text = line.slice(i + 1).trim().replace(/\s+/g, " ");
  const a = readNumber(text);
  if (!a) return { label, done: null, text, how: "none" };
  const rest = text.slice(a[1].length);
  if (/^\s*%/.test(rest)) return { label, done: a[0] / 100, text, how: "percent" };
  const of = /^\s*(?:\/|of\s)\s*/i.exec(rest);
  const b = of ? readNumber(rest.slice(of[0].length)) : null;
  if (b) return { label, done: b[0] > 0 ? a[0] / b[0] : 0, text, how: "fraction" };
  return { label, done: a[0] / 100, text, how: "number" };
}

/** Whole cells: anything started shows a cell, and only finished is full. */
function cellsDone(done: number): number {
  if (done >= 1) return PROGRESS_WIDTH;
  if (done <= 0) return 0;
  return Math.min(PROGRESS_WIDTH - 1, Math.max(1, Math.round(done * PROGRESS_WIDTH)));
}

export function progressChart(src: string): string {
  const rows = lines(src).map(splitProgress).filter((p) => p.label && p.done !== null);
  if (!rows.length) return "";
  const labelW = Math.max(...rows.map((p) => strWidth(p.label)));
  return rows
    .map((p) => {
      const n = cellsDone(p.done!);
      // Under the bar, centred on it: the value as written, and for a
      // fraction its percent too.
      const under = progressText(p);
      const at = labelW + 2 + Math.max(0, Math.floor((PROGRESS_WIDTH - strWidth(under)) / 2));
      return `${pad(p.label, labelW)} │${"█".repeat(n)}${"░".repeat(PROGRESS_WIDTH - n)}│\n${" ".repeat(at)}${under}`;
    })
    .join("\n");
}

/** The line under a bar: "60%", or "7/10 tasks · 70%" for a fraction. */
const progressText = (p: Progress) => (p.how === "fraction" ? `${p.text} · ${Math.round(p.done! * 100)}%` : p.text);

/** A progress chart's source from its drawing (a bar line, then its value
 *  under it), or null when the drawing isn't one. A fraction's percent is
 *  worked out again, so a stale one (its total changed elsewhere) is dropped. */
export function parseProgressArt(art: string): string | null {
  const rows = art.split("\n").filter((l) => l.trim());
  if (!rows.length || rows.length % 2) return null;
  const out: string[] = [];
  for (let i = 0; i < rows.length; i += 2) {
    const m = /^(.*?)[ \t]*│[█░]*│[ \t]*$/.exec(rows[i]);
    if (!m || !m[1].trim()) return null;
    let text = rows[i + 1].trim();
    const pct = / · -?\d+(?:\.\d+)?%$/.exec(text);
    if (pct && splitProgress(`x: ${text.slice(0, pct.index)}`).how === "fraction") text = text.slice(0, pct.index);
    out.push(`${m[1].trim()}: ${text}`);
  }
  return out.join("\n");
}

export function progressWarnings(src: string): string[] {
  const out: string[] = [];
  for (const l of lines(src)) {
    const p = splitProgress(l);
    if (p.done === null) out.push(`“${l}” has no value: write it as “Label: 60%” or “Label: 3/5”.`);
    else if (!p.label) out.push(`A bar with the value ${p.text} has no label.`);
    else if (p.how === "number") out.push(`“${p.label}: ${p.text}” has no % or total, so it is drawn as ${p.text}%: write “${p.text}%” or “${p.text}/total”.`);
    else if (p.how === "fraction" && !/[1-9]/.test(p.text.split(/\/|\bof\b/i)[1] ?? "")) out.push(`“${p.label}” is out of zero, so it is drawn empty.`);
    else if (p.done < 0) out.push(`“${p.label}” is below zero (${p.text}), so it is drawn empty.`);
    else if (p.done > 1) out.push(`“${p.label}” is over 100% (${p.text}), so it is drawn full.`);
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

interface LineData { xs: string[]; series: { name: string; ys: (number | null)[]; empty: number }[] }

function parseLine(src: string): LineData {
  const data: LineData = { xs: [], series: [] };
  for (const l of lines(src)) {
    const i = l.indexOf(":");
    if (i < 0) continue;
    const name = l.slice(0, i).trim();
    const vals = l.slice(i + 1).split(/[,;]|\s{2,}|\t/).map((v) => v.trim());
    // An empty value in a series is a gap there; trailing ones are nothing.
    while (vals.length && vals[vals.length - 1] === "") vals.pop();
    if (/^x$/i.test(name)) data.xs = vals.filter((v) => v !== "");
    else data.series.push({ name, ys: vals.map((v) => (/^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(v) ? Number(v) : null)), empty: vals.filter((v) => v === "").length });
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
    if (s.ys.filter((y) => y === null).length > s.empty) out.push(`“${s.name}” has a value that isn't a number, drawn as a gap.`);
  }
  if (series.length > 4) out.push(`${series.length} series are hard to tell apart in text, and their lines tangle: four at most reads well, so consider splitting the chart.`);
  return out;
}

// ----------------------------------------------------------------- heatmap

/** Lightest to darkest: the range of the values in four equal parts. */
const SHADES = ["░", "▒", "▓", "█"];
/** Where a row has no number. */
const HOLE = "·";
/** Wider than this reads badly in a document and in a terminal. */
const HEAT_MAX_WIDTH = 80;

/** A heatmap's cells are as wide as its longest column label and a space. */
const heatCell = (xs: string[]) => Math.max(2, ...xs.map((x) => strWidth(x) + 1));

export function heatChart(src: string): string {
  const { xs, series } = parseLine(src);
  const all = series.flatMap((s) => s.ys.slice(0, xs.length).filter((y): y is number => y !== null));
  if (!series.length || !xs.length || !all.length) return "";
  const [min, max] = [Math.min(...all), Math.max(...all)];
  const part = (max - min) / SHADES.length;
  const shade = (y: number) => SHADES[max === min ? SHADES.length - 1 : Math.min(SHADES.length - 1, Math.floor((y - min) / part))] ?? HOLE;
  const cw = heatCell(xs);
  const labelW = Math.max(...series.map((s) => strWidth(s.name)));
  const out = series.map((s) => `${pad(s.name, labelW)} │${xs.map((_, i) => (typeof s.ys[i] === "number" ? shade(s.ys[i] as number) : HOLE).repeat(cw)).join("")}`);
  out.push(`${" ".repeat(labelW)} └${"─".repeat(cw * xs.length)}`);
  out.push(`${" ".repeat(labelW + 2)}${xs.map((x) => pad(x, cw)).join("")}`.trimEnd());
  // What each shade stands for: where its part of the range starts.
  const key = max === min ? `${SHADES[SHADES.length - 1]} ${fmt(min)}` : SHADES.map((c, i) => `${c} from ${fmt(min + part * i)}`).join("   ") + ` to ${fmt(max)}`;
  out.push("", `${" ".repeat(labelW + 2)}${key}`);
  return out.join("\n");
}

export function heatWarnings(src: string): string[] {
  const { xs, series } = parseLine(src);
  const out: string[] = [];
  if (!series.length) out.push("No rows: add a line like “Monday: 3, 8, 12”, with “x: 9am, 12pm, 3pm” above it for the columns.");
  for (const s of series) {
    if (s.ys.length !== xs.length) out.push(`“${s.name}” has ${s.ys.length} values for ${xs.length} columns.`);
    if (s.ys.filter((y) => y === null).length > s.empty) out.push(`“${s.name}” has a value that isn't a number, drawn as ${HOLE}.`);
  }
  const width = series.length && xs.length ? Math.max(...series.map((s) => strWidth(s.name))) + 2 + heatCell(xs) * xs.length : 0;
  if (width > HEAT_MAX_WIDTH) out.push(`The heatmap is ${width} characters wide, more than ${HEAT_MAX_WIDTH}: shorten the column labels, or make the columns the rows.`);
  return out;
}

export const _internal = { parseLine, niceMax };
