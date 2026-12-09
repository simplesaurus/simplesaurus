// A grid: rows by columns of short cells, each a status mark and a few
// words ("done 76", "failed 2/67", "-"). For results that are words rather
// than numbers: tests by commit, findings by commit, options by property.
// The source is the heatmap's ("x:" for the columns, then "Name: a, b, c"),
// with `|` between cells instead of commas when a cell holds a comma.
//
//                 5b3540be   2a0492d9
//                 ────────   ────────
//   masque-masks  ✓ 76       ✓ 76
//   file-tasks    ✗ 65/67    ✓ 67
//
//   ✓ done · ✗ failed

import { strWidth } from "./canvas";
import { lines } from "./charts";
import { markKey, readMark, type Marked } from "./marks";

export const GRID_MAX_WIDTH = 80;
const GAP = 3;

export interface GridRow {
  name: string;
  cells: Marked[];
}

/** Cells of a list: split at `|` when the text has one, else at commas. */
const cellsOf = (text: string) => (text.includes("|") ? text.split("|") : text.split(",")).map((c) => c.trim());

/** Columns and rows of a grid's source. A row is "Name: cell, cell". */
export function readGrid(src: string): { xs: string[]; rows: GridRow[] } {
  let xs: string[] = [];
  const rows: GridRow[] = [];
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const name = line.slice(0, i).trim();
    const rest = line.slice(i + 1).trim();
    if (/^x$/i.test(name)) xs = rest ? cellsOf(rest) : [];
    else if (name) rows.push({ name, cells: rest ? cellsOf(rest).map(readMark) : [] });
  }
  return { xs, rows };
}

const cellText = (c: Marked) => (c.mark ? `${c.mark.glyph}${c.rest ? ` ${c.rest}` : ""}` : c.rest);
const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - strWidth(s)));

function layout(src: string) {
  const { xs, rows } = readGrid(src);
  const n = Math.max(xs.length, ...rows.map((r) => r.cells.length), 0);
  const nameW = Math.max(0, ...rows.map((r) => strWidth(r.name)));
  const colW = Array.from({ length: n }, (_, c) => Math.max(1, strWidth(xs[c] ?? ""), ...rows.map((r) => strWidth(cellText(r.cells[c] ?? { mark: null, word: "", rest: "" })))));
  const width = nameW + colW.reduce((s, w) => s + GAP + w, 0);
  return { xs, rows, n, nameW, colW, width };
}

export function gridChart(src: string): string {
  const { xs, rows, nameW, colW } = layout(src);
  if (!rows.length) return "";
  const line = (first: string, cells: string[]) => (pad(first, nameW) + cells.map((c, i) => " ".repeat(GAP) + pad(c, colW[i]!)).join("")).trimEnd();
  const out: string[] = [];
  if (xs.some(Boolean)) {
    out.push(line("", colW.map((_, i) => xs[i] ?? "")));
    out.push(line("", colW.map((w, i) => (xs[i] ? "─".repeat(w) : ""))));
  }
  for (const r of rows) out.push(line(r.name, colW.map((_, i) => (r.cells[i] ? cellText(r.cells[i]!) : ""))));
  const key = markKey(rows.flatMap((r) => r.cells));
  if (key) out.push("", key);
  return out.join("\n");
}

export function gridWarnings(src: string): string[] {
  const { xs, rows, width } = layout(src);
  const out: string[] = [];
  if (!rows.length) out.push("No rows: add a line like “Tests: done 76, failed 2/67”, with “x: first, second” above it for the columns.");
  if (xs.length) for (const r of rows) if (r.cells.length !== xs.length) out.push(`“${r.name}” has ${r.cells.length} cells for ${xs.length} columns.`);
  if (width > GRID_MAX_WIDTH) out.push(`The grid is ${width} characters wide, more than ${GRID_MAX_WIDTH}: shorten the cells or column labels, or make the columns the rows.`);
  return out;
}
