// Chart data from outside Simplesaurus: a CSV or TSV file, or a link to a
// table on the web. A Google Sheets link is turned into the address of that
// sheet as CSV (one tab of it, and a range of its cells when one is given).
//
// What is read becomes the chart's source (charts.ts), so an imported chart
// is kept in the file like any other and can be edited afterwards. A chart
// whose data came from a link credits it under the chart (credit.ts).
//
// No browser or app code here: only text in, text out.

import type { DiagramKind } from "./render";

/** The kinds of chart that take a table of data. */
export type TableChart = "bar" | "line" | "heatmap";
export const takesTable = (kind: DiagramKind): kind is TableChart => kind === "bar" || kind === "line" || kind === "heatmap";

// ------------------------------------------------------------------ cells

/** Which character separates a file's cells: a tab where its first line has
 *  one, else whichever of ; and , its first line has more of (a comma is
 *  the decimal point in much of Europe, so files from there use ;). */
function separatorOf(text: string): string {
  const first = text.split(/\r?\n/, 1)[0] ?? "";
  if (first.includes("\t")) return "\t";
  const bare = first.replace(/"[^"]*"/g, "");
  return (bare.match(/;/g)?.length ?? 0) > (bare.match(/,/g)?.length ?? 0) ? ";" : ",";
}

/** The cells of a CSV or TSV file, row by row. A cell in double quotes may
 *  hold the separator, a line break, and a quote written twice. Rows and
 *  columns with nothing in them are left out. */
export function parseDelimited(text: string): string[][] {
  const src = text.replace(/^﻿/, "");
  const sep = separatorOf(src);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quoted) {
      if (c !== '"') cell += c;
      else if (src[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === sep) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && src[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  const trimmed = rows.map((r) => r.map((c) => c.replace(/\s+/g, " ").trim())).filter((r) => r.some((c) => c !== ""));
  const width = Math.max(0, ...trimmed.map((r) => r.length));
  const used = Array.from({ length: width }, (_, i) => trimmed.some((r) => (r[i] ?? "") !== ""));
  return trimmed.map((r) => used.flatMap((keep, i) => (keep ? [r[i] ?? ""] : [])));
}

// ------------------------------------------------------------------ links

export interface TableLink {
  /** Where the cells are fetched from, as CSV. */
  fetch: string;
  /** The address a reader is sent to: the link as it was given. */
  cite: string;
  /** A Google Sheets link. */
  google: boolean;
}

/** Where to fetch a link's table from. A Google Sheets link (as copied from
 *  the address bar or from Share, or one published to the web) becomes its
 *  CSV export: the tab the link names (`gid`), and `range` of its cells
 *  ("A1:D12") when given, else the range the link itself names. Any other
 *  link is fetched as it is. Null when it isn't a web address. */
export function tableLink(link: string, range = ""): TableLink | null {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return null;
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") return null;
  const cite = u.toString();
  const sheet = u.hostname === "docs.google.com" ? /^\/spreadsheets\/d\/(e\/)?([A-Za-z0-9_-]+)/.exec(u.pathname) : null;
  if (!sheet) return { fetch: cite, cite, google: false };
  // The tab and range are after the # in a link copied from the address bar.
  const named = new URLSearchParams(`${u.search.replace(/^\?/, "")}&${u.hash.replace(/^#/, "")}`);
  const cells = range.trim() || named.get("range") || "";
  const q = new URLSearchParams();
  const gid = named.get("gid");
  const published = !!sheet[1];
  q.set(published ? "output" : "format", "csv");
  if (gid) q.set("gid", gid);
  if (published && gid) q.set("single", "true");
  if (cells) q.set("range", cells);
  return { fetch: `https://docs.google.com/spreadsheets/d/${published ? "e/" : ""}${sheet[2]}/${published ? "pub" : "export"}?${q}`, cite, google: true };
}

// ----------------------------------------------------------------- source

/** A number as a spreadsheet shows one ("1,234.5", "$12", "45%", "1 200"),
 *  as a chart's source writes it; null when the cell isn't a number. */
export function plainNumber(cell: string): string | null {
  const s = cell.replace(/^[$€£¥]\s*/, "").replace(/\s*%$/, "").replace(/(?<=\d)[\s  ](?=\d{3}\b)/g, "");
  const grouped = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s) ? s.replace(/,/g, "") : s;
  return /^-?\d+(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(grouped) ? grouped : null;
}

/** A label or a value in a source's comma-separated list: no commas,
 *  semicolons or colons, which the source reads as its own. */
const word = (cell: string) => cell.replace(/[,;:]/g, " ").replace(/\s+/g, " ").trim();
const value = (cell: string) => plainNumber(cell) ?? word(cell);

/** A chart's source from a table's cells, read as a spreadsheet lays one
 *  out. A line chart: the first column the x values, each other column a
 *  series named by its heading. A heatmap: the heading row its columns,
 *  each other row a row named by its first cell. A bar chart: the first
 *  column the labels, the second the values. A table with no heading row
 *  (its first row's cells are all numbers) gets headings 1, 2, 3. "" when
 *  there is nothing to draw. */
export function sourceFromCells(kind: TableChart, cells: string[][]): string {
  if (!cells.length || (cells[0]?.length ?? 0) < 2) return "";
  if (kind === "bar") {
    // A heading row has no number in its second cell: left out. The value
    // is kept as written, unit and all ("120 ms"), without a currency sign.
    const amount = (r: string[]) => (r[1] ?? "").replace(/^[$€£¥]\s*/, "").trim();
    return cells
      .filter((r) => /^-?\d/.test(amount(r)))
      .map((r, i) => `${word(r[0] ?? "") || `Row ${i + 1}`}: ${amount(r)}`)
      .join("\n");
  }
  const headed = !(cells[0] ?? []).slice(1).every((c) => plainNumber(c) !== null);
  const head = headed ? (cells[0] ?? []) : ["", ...(cells[0] ?? []).slice(1).map((_, i) => String(i + 1))];
  const rows = headed ? cells.slice(1) : cells;
  if (!rows.length) return "";
  if (kind === "heatmap") return [`x: ${head.slice(1).map(word).join(", ")}`, ...rows.map((r, i) => `${word(r[0] ?? "") || `Row ${i + 1}`}: ${head.slice(1).map((_, j) => value(r[j + 1] ?? "")).join(", ")}`)].join("\n");
  return [`x: ${rows.map((r) => word(r[0] ?? "")).join(", ")}`, ...head.slice(1).map((h, j) => `${word(h) || `Series ${j + 1}`}: ${rows.map((r) => value(r[j + 1] ?? "")).join(", ")}`)].join("\n");
}

/** Why a file gave no chart, in the app's words. */
export const NOTHING_TO_DRAW = "No table found there: it needs at least two columns, with numbers after the first.";
