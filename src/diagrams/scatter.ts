// A scatter chart: points placed by two numbers, each lettered, named in a
// key underneath. For trade-offs: what each setting costs against what it
// gains, where the best ones sit.
//
//   x: share of words read %
//   y: score
//   No GLiNER: 0, 0.892
//   Where unsure: 61, 0.907
//   Everywhere: 100, 0.911

import { strWidth } from "./canvas";
import { lines } from "./charts";

export const SCATTER_W = 48;
export const SCATTER_H = 11;
const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

export interface Point { name: string; x: number; y: number; xs: string; ys: string }

export function readScatter(src: string): { xName: string; yName: string; points: Point[]; problems: string[] } {
  let xName = "", yName = "";
  const points: Point[] = [];
  const problems: string[] = [];
  for (const line of lines(src)) {
    const i = line.lastIndexOf(":");
    if (i < 0) continue;
    const name = line.slice(0, i).trim();
    const rest = line.slice(i + 1).trim();
    if (/^x$/i.test(name)) xName = rest;
    else if (/^y$/i.test(name)) yName = rest;
    else {
      const m = /^(-?[\d.]+(?:e-?\d+)?)\s*,\s*(-?[\d.]+(?:e-?\d+)?)$/i.exec(rest);
      if (!m || !Number.isFinite(+m[1]!) || !Number.isFinite(+m[2]!)) problems.push(`“${line}” should be a name and two numbers: “Setting: 61, 0.907”.`);
      else points.push({ name, x: +m[1]!, y: +m[2]!, xs: m[1]!, ys: m[2]! });
    }
  }
  if (points.length > LETTERS.length) problems.push(`${points.length} points: only the first ${LETTERS.length} are drawn.`);
  return { xName, yName, points: points.slice(0, LETTERS.length), problems };
}

/** The range of the values, its ends the smallest and largest (so the axis
 *  says exactly where they are), and a tick label with as many decimals as
 *  the range needs. */
function range(vs: number[]): { lo: number; hi: number; label: (v: number) => string } {
  let [lo, hi] = [Math.min(...vs), Math.max(...vs)];
  if (hi === lo) [lo, hi] = [lo - 1, hi + 1];
  const decimals = Math.max(0, Math.min(6, 1 - Math.floor(Math.log10(hi - lo))));
  return { lo, hi, label: (v) => (Math.abs(v) < 1e-12 ? "0" : v.toFixed(decimals)) };
}

export function scatterChart(src: string): string {
  const { xName, yName, points } = readScatter(src);
  if (!points.length) return "";
  const X = range(points.map((p) => p.x));
  const Y = range(points.map((p) => p.y));
  const yTicks = [Y.hi, (Y.lo + Y.hi) / 2, Y.lo].map((v) => Y.label(v));
  const lw = Math.max(...yTicks.map(strWidth));
  const grid = Array.from({ length: SCATTER_H }, () => Array.from({ length: SCATTER_W }, () => " "));
  const colOf = (x: number) => Math.round(((x - X.lo) / (X.hi - X.lo)) * (SCATTER_W - 1));
  const rowOf = (y: number) => SCATTER_H - 1 - Math.round(((y - Y.lo) / (Y.hi - Y.lo)) * (SCATTER_H - 1));
  points.forEach((p, i) => {
    const [r, c0] = [rowOf(p.y), colOf(p.x)];
    // Two points in one cell: the later one goes beside it, to the right,
    // or to the left at the right-hand edge (a row holds every letter).
    const free = [...Array(SCATTER_W).keys()].map((k) => c0 + k).filter((c) => c < SCATTER_W).concat([...Array(c0).keys()].reverse());
    const c = free.find((x) => grid[r]![x] === " ") ?? c0;
    grid[r]![c] = LETTERS[i]!;
  });
  const tickRow = new Map([[0, yTicks[0]!], [Math.floor((SCATTER_H - 1) / 2), yTicks[1]!], [SCATTER_H - 1, yTicks[2]!]]);
  const out: string[] = [];
  if (yName) out.push(yName);
  grid.forEach((row, r) => {
    const t = tickRow.get(r);
    out.push(`${(t ?? "").padStart(lw)} ${t !== undefined ? "┤" : "│"}${row.join("")}`.trimEnd());
  });
  const mid = Math.floor((SCATTER_W - 1) / 2);
  out.push(`${" ".repeat(lw)} └${[...Array(SCATTER_W).keys()].map((c) => (c === 0 || c === mid || c === SCATTER_W - 1 ? "┬" : "─")).join("")}`);
  const xs = [X.lo, (X.lo + X.hi) / 2, X.hi].map((v) => X.label(v));
  const axis = Array.from({ length: lw + 2 + SCATTER_W + 4 }, () => " ");
  const put = (at: number, s: string) => [...s].forEach((ch, i) => (axis[at + i] = ch));
  put(lw + 2, xs[0]!);
  put(lw + 2 + mid - Math.floor(strWidth(xs[1]!) / 2), xs[1]!);
  put(lw + 2 + SCATTER_W - strWidth(xs[2]!), xs[2]!);
  out.push(axis.join("").trimEnd());
  if (xName) out.push(`${" ".repeat(lw + 2 + Math.max(0, Math.floor((SCATTER_W - strWidth(xName)) / 2)))}${xName}`);
  out.push("", ...points.map((p, i) => `${LETTERS[i]}  ${p.name} (${p.xs}, ${p.ys})`));
  return out.join("\n");
}

export function scatterWarnings(src: string): string[] {
  const { points, problems } = readScatter(src);
  return [...problems, ...(points.length ? [] : ["No points: add “x: what across”, “y: what up”, then a line like “Setting: 61, 0.907” for each point."])];
}

/** In plain English: each point, and which is highest and furthest along. */
export function scatterInWords(src: string): string {
  const { xName, yName, points } = readScatter(src);
  if (!points.length) return "Scatter chart with nothing in it.";
  const [xn, yn] = [xName || "x", yName || "y"];
  const top = points.reduce((a, b) => (b.y > a.y ? b : a));
  const says = points.map((p) => `${p.name}: ${xn} ${p.xs}, ${yn} ${p.ys}.`);
  return [`Scatter chart of ${points.length} point${points.length === 1 ? "" : "s"}, ${yn} against ${xn}.`, ...says, `The highest ${yn} is ${top.name}'s, ${top.ys}.`].join(" ");
}
