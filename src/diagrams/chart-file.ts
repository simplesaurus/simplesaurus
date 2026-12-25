// Diagrams and charts in the file, readable and editable in any Markdown
// editor, with nothing hidden. Every kind is kept the same way: one code
// block in its kind's language holding its drawing, a "── source ──" line,
// then its source (source-line.ts):
//
//   ```bar
//   Postgres │████████████████████████████████████████ 120 ms
//   MySQL    │███████████████████████████████▋         95 ms
//   ── source ──
//   Postgres: 120 ms
//   MySQL: 95 ms
//   ```
//
// The source is what the diagram is. Change it, in any editor, and the
// drawing is made again from it when the file is next opened in the app or
// written by the command (`redrawCharts`). A drawing changed by hand is
// drawn over the same way: the drawing is never read to find out what the
// diagram says.
//
// Older files have three other forms, each read once and written this way
// (`upgradeCharts`, `redrawCharts`):
//   - before December 2026, a ```text drawing and its source hidden in an
//     HTML comment at the end of the file;
//   - up to version 0.3.0, a chart or a tree, layers or timeline diagram as its
//     drawing alone, read back for its source (read-art.ts);
//   - up to version 0.3.0, a line chart's or heatmap's numbers in a table under it,
//     or for a numbered figure in an appendix, "Data for Figure N".

import { KINDS, render, type DiagramKind } from "./render";
import { blockText, hasSourceLine, splitBlock } from "./source-line";
import { READABLE, sourceOfArt } from "./read-art";
import { strWidth } from "./canvas";
import { hash, parseComment } from "./format";
import { metaBlocks } from "../format/meta";
import { figuresIn, figureRef } from "../figures";
import { parseProgressArt } from "./charts";

export type ChartKind = "bar" | "line" | "progress" | "heatmap";
export const CHART_KINDS: ChartKind[] = ["bar", "line", "progress", "heatmap"];
export const isChartKind = (k: string): k is ChartKind => (CHART_KINDS as string[]).includes(k);

/** Kinds older files keep as their drawing alone (read once, above): the
 *  charts, and the diagrams whose drawing can be read back (read-art.ts). */
export const PLAIN_KINDS: DiagramKind[] = [...CHART_KINDS, ...READABLE];
export const isPlainKind = (k: string): k is DiagramKind => (PLAIN_KINDS as string[]).includes(k);

export const APPENDIX = "Appendix: Data for figures";

/** The charts whose data older files keep in a table. */
export const hasTable = (kind: string): kind is "line" | "heatmap" => kind === "line" || kind === "heatmap";

// ------------------------------------------------------------------ bar

const BAR_LINE = /^(.*?)[ \t]*│[█▉▊▋▌▍▎▏]*[ \t]*(.*)$/;

/** A bar or progress chart's source from its drawing, or null. */
export const drawnChartSource = (kind: DiagramKind, art: string): string | null =>
  kind === "bar" ? parseBarArt(art) : kind === "progress" ? parseProgressArt(art) : null;

/** A bar chart's source from its drawing ("Label: 120 ms" a bar), or null
 *  when a line isn't a bar. */
export function parseBarArt(art: string): string | null {
  const rows = art.split("\n").filter((l) => l.trim());
  if (!rows.length) return null;
  const out: string[] = [];
  for (const l of rows) {
    const m = BAR_LINE.exec(l);
    if (!m || !m[1].trim()) return null;
    out.push(`${m[1].trim()}: ${(m[2] ?? "").trim()}`.trimEnd());
  }
  return out.join("\n");
}

// ----------------------------------------------------------------- line

interface Cells {
  x: string;
  xs: string[];
  series: { name: string; vals: string[] }[];
}

/** A line chart's source as cells, values as written ("x: 1, 2" then
 *  "Name: y1, y2"). */
function sourceCells(source: string): Cells {
  const out: Cells = { x: "x", xs: [], series: [] };
  for (const raw of source.split("\n")) {
    const l = raw.trim();
    if (!l || l.startsWith("#")) continue;
    const i = l.indexOf(":");
    if (i < 0) continue;
    const name = l.slice(0, i).trim();
    const vals = l.slice(i + 1).split(/[,;]|\s{2,}|\t/).map((v) => v.trim());
    while (vals.length && vals.at(-1) === "") vals.pop();
    if (/^x$/i.test(name)) out.xs = vals;
    else out.series.push({ name, vals });
  }
  return out;
}

const cell = (s: string) => s.replace(/\|/g, "\\|").trim();

/** The table for a line chart's source. `x`: the first column's heading. */
export function lineTable(source: string, x = "x"): string {
  const c = sourceCells(source);
  return tableOf([x, ...c.series.map((s) => s.name)], c.xs.map((xv, i) => [xv, ...c.series.map((s) => s.vals[i] ?? "")]));
}

/** The table for a heatmap's source, laid out as it is drawn: its columns
 *  across the top, and a row for each of its rows. */
export function heatTable(source: string): string {
  const c = sourceCells(source);
  return tableOf(["", ...c.xs], c.series.map((s) => [s.name, ...c.xs.map((_, i) => s.vals[i] ?? "")]));
}

/** The table a chart's data is kept in. */
export const chartTable = (kind: "line" | "heatmap", source: string) => (kind === "line" ? lineTable(source) : heatTable(source));

function tableOf(head: string[], rows: string[][]): string {
  // Laid out as the app writes tables (each column as wide as its widest
  // cell, left-aligned), so the app saving it changes nothing.
  const all = [head, ...rows].map((r) => r.map(cell));
  const widths = head.map((_, i) => Math.max(2, ...all.map((r) => strWidth(r[i] ?? ""))));
  const line = (cells: string[]) => `| ${cells.map((c, i) => c + " ".repeat(widths[i] - strWidth(c))).join(" | ")} |`;
  return [line(all[0]), line(widths.map((w) => ":" + "-".repeat(w - 1))), ...all.slice(1).map(line)].join("\n");
}

/** A Markdown table's cells, row by row (the line under the heading left out). */
export function tableCells(md: string): string[][] {
  const rows = md
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"));
  const split = (l: string) =>
    l
      .replace(/^\|/, "")
      .replace(/\|\s*$/, "")
      .split(/(?<!\\)\|/)
      .map((c) => c.replace(/\\\|/g, "|").trim());
  return rows.filter((_, i) => i !== 1 || !/^\|[\s:|-]+\|?$/.test(rows[1])).map(split);
}

/** A line chart's source from its table's cells: the first column the x
 *  values, each other column a series. */
export function tableSource(cells: string[][]): string {
  if (cells.length < 2) return "";
  const [head, ...rows] = cells;
  const col = (i: number) => rows.map((r) => r[i] ?? "");
  const lines = [`x: ${col(0).join(", ")}`];
  for (let i = 1; i < head.length; i++) lines.push(`${head[i] || `Series ${i}`}: ${col(i).join(", ")}`.replace(/(, )+$/, ""));
  return lines.join("\n");
}

/** A heatmap's source from its table's cells: the heading row its columns,
 *  each other row a row of the heatmap, named by its first cell. */
export function heatSource(cells: string[][]): string {
  if (cells.length < 2) return "";
  const head = cells[0] ?? [];
  const rows = cells.slice(1);
  return [`x: ${head.slice(1).join(", ")}`, ...rows.map((r, i) => `${r[0] || `Row ${i + 1}`}: ${r.slice(1).join(", ")}`.replace(/(, )+$/, ""))].join("\n");
}

/** A chart's source from the cells of the table its data is kept in. */
export const chartTableSource = (kind: "line" | "heatmap", cells: string[][]) => (kind === "line" ? tableSource(cells) : heatSource(cells));

// --------------------------------------------------------------- finding

export interface ChartInFile {
  kind: DiagramKind;
  art: string;
  /** What it is drawn from ("" if its data is missing). */
  source: string;
  /** The code block, fences included. */
  start: number;
  end: number;
  /** The figure it is, if it has a caption. */
  figure: string | null;
  /** Its source is in view under its drawing (source-line.ts). */
  sourced: boolean;
  /** A line chart's or heatmap's table, and the "Data for Figure N" line above it if any. */
  table: { start: number; end: number; md: string; caption: { start: number; end: number } | null } | null;
}

const FENCE = new RegExp(`^\`\`\`(${KINDS.map((k) => k.kind).join("|")})[ \\t]*\\n([\\s\\S]*?)\\n?\`\`\`[ \\t]*$`, "gm");
/** Does the file hold a code block in a diagram's language? (Quick: asked of every file opened.) */
const ANY_FENCE = new RegExp(`^\`\`\`(?:${KINDS.map((k) => k.kind).join("|")})[ \\t]*$`, "m");
export const hasDiagramFence = (md: string) => ANY_FENCE.test(md);
const TABLE_AT = /^(?:\|[^\n]*\|?[ \t]*(?:\n|$))+/;
const dataCaption = (id: string) => new RegExp(`^[*_]Data for \\[Figure (?:\\d+|\\?)\\]\\(#${id.replace(/[-]/g, "\\-")}\\)\\.?[*_][ \\t]*$`, "m");

/** The table starting at `at` (after blank lines), if one does. */
function tableAfter(md: string, at: number): { start: number; end: number; md: string } | null {
  const lead = /^\s*/.exec(md.slice(at))![0];
  const start = at + lead.length;
  const m = TABLE_AT.exec(md.slice(start));
  if (!m || !/^[^\n]*\n\|?[ \t]*:?-+:?[ \t]*(?:\||$)/.test(m[0])) return null;
  const text = m[0].replace(/\n$/, "");
  return { start, end: start + text.length, md: text };
}

/** The charts in a file, in order. */
export function chartsIn(md: string): ChartInFile[] {
  const figures = figuresIn(md);
  const out: ChartInFile[] = [];
  for (const m of md.matchAll(FENCE)) {
    const kind = m[1] as DiagramKind;
    const sourced = hasSourceLine(m[2]!);
    // A ```flow block of something else (no source line) isn't a diagram.
    if (!sourced && !isPlainKind(kind)) continue;
    const split = sourced ? splitBlock(m[2]!) : null;
    const art = split ? split.art! : m[2]!;
    const start = m.index!;
    const end = start + m[0].length;
    const fig = figures.find((f) => f.caption.aboveAt === start) ?? null;
    let table: ChartInFile["table"] = null;
    if (hasTable(kind)) {
      const cap = fig ? dataCaption(fig.id).exec(md) : null;
      if (cap) {
        const t = tableAfter(md, cap.index! + cap[0].length);
        if (t) table = { ...t, caption: { start: cap.index!, end: cap.index! + cap[0].length } };
      }
      if (!table) {
        const t = tableAfter(md, fig ? fig.caption.end : end);
        if (t) table = { ...t, caption: null };
      }
    }
    const source = split ? split.source : kind === "bar" || kind === "progress" ? (drawnChartSource(kind, art) ?? "") : hasTable(kind) ? (table ? chartTableSource(kind, tableCells(table.md)) : "") : (sourceOfArt(kind, art) ?? "");
    out.push({ kind, art, source, start, end, figure: fig?.id ?? null, table, sourced });
  }
  return out;
}

/** The file with every diagram drawn from its source: one whose source
 *  was changed (in another editor, by an agent) is drawn again, and one in
 *  an older form (its drawing alone, or its numbers in a table) is written
 *  with its source under its drawing, the table gone. Run when a file is
 *  opened and when the command writes one. A source that draws nothing
 *  leaves its drawing as it is. */
export function redrawCharts(md: string): string {
  let out = md;
  // One at a time, found again after each: taking a table out of the
  // appendix moves everything after it.
  for (let guard = 0; guard < 10_000; guard++) {
    const charts = chartsIn(out);
    const at = charts.findIndex((c) => {
      if (!c.source) return false;
      // An older block with no source line whose text reads back as itself
      // has nothing drawn in it (a ```tree block of plain lines, or of the
      // tree command's ASCII output, is a "tree" of roots): it isn't ours
      // to rewrite with its own text under it.
      if (!c.sourced && c.source === c.art) return false;
      const art = render(c.kind, c.source);
      return !!art && !(c.sourced && art === c.art);
    });
    const todo = charts[at];
    if (!todo) break;
    let { start, end } = todo;
    if (!todo.sourced && todo.table) {
      out = removeChartData(out, todo);
      // (Its table may be before it, in an appendix that isn't at the end:
      // found again, where it now is.)
      const moved = chartsIn(out)[at];
      if (!moved) break;
      ({ start, end } = moved);
    }
    out = out.slice(0, start) + diagramFence(todo.kind, todo.source) + out.slice(end);
  }
  return out;
}

// --------------------------------------------------------------- writing

/** The file with each diagram that has its source in view as its drawing
 *  alone, in a ```text block: for Markdown given to other tools (export).
 *  `ink`: drawings made by hand stay as they are, for a page or a Word file
 *  to draw from their strokes. */
export function drawingsOnly(md: string, ink = false): string {
  let out = md;
  for (const c of chartsIn(md).reverse()) if (c.sourced && !(ink && c.kind === "drawing")) out = out.slice(0, c.start) + "```text\n" + c.art + "\n```" + out.slice(c.end);
  return out;
}

/** A new diagram as the file keeps it: its drawing and its source under
 *  it, whatever its kind. Null if the source draws nothing. */
export function diagramMarkdown(kind: DiagramKind, source: string): { art: string; markdown: string } | null {
  const art = render(kind, source);
  if (!art) return null;
  return { art, markdown: diagramFence(kind, source, art) };
}

/** A diagram as a block: its drawing and its source under it. */
export function diagramFence(kind: DiagramKind, source: string, art = render(kind, source)): string {
  return "```" + kind + "\n" + blockText(art, source) + "\n```";
}

/** Where the body ends: before the AI use line, the bibliography's
 *  entries and the hidden blocks, whichever comes first. */
function bodyEnd(md: string): number {
  const at = [/^\*AI use:\*/m, /^\[\^[^\]\s]+\]:/m, /^<!--\s*simplesaurus:/m].map((re) => re.exec(md)?.index ?? md.length);
  return Math.min(...at);
}

/** The file with a line chart's data (`table`) for figure `id` added to the
 *  appendix, which is made at the end of the body if there is none. */
export function addChartData(md: string, id: string, table: string): string {
  const data = `*Data for ${figureRef(0, id)}.*\n\n${table}`;
  const head = new RegExp(`^##[ \\t]+${APPENDIX}[ \\t]*$`, "m").exec(md);
  if (head) {
    // At the end of the appendix: up to the next heading at its level or above.
    const rest = md.slice(head.index + head[0].length);
    const next = /^#{1,2}[ \t]/m.exec(rest);
    const at = Math.min(head.index + head[0].length + (next ? next.index : rest.length), bodyEnd(md));
    const before = md.slice(0, at).trimEnd();
    return `${before}\n\n${data}\n\n${md.slice(at).replace(/^\n+/, "")}`.replace(/\n+$/, "\n");
  }
  const at = bodyEnd(md);
  const before = md.slice(0, at).trimEnd();
  const after = md.slice(at).replace(/^\n+/, "");
  return `${before}\n\n## ${APPENDIX}\n\n${data}\n${after ? `\n${after}` : ""}`;
}

/** The file without a line chart's table (and its caption, and the
 *  appendix if that leaves it empty). */
export function removeChartData(md: string, c: ChartInFile): string {
  if (!c.table) return md;
  const from = c.table.caption ? c.table.caption.start : c.table.start;
  const rest = md.slice(c.table.end).replace(/^\n+/, "");
  // (Nothing after it: the file ends where it did, with one newline.)
  let out = (md.slice(0, from).trimEnd() + (rest ? `\n\n${rest}` : "\n")).replace(/\n{3,}/g, "\n\n");
  out = out.replace(new RegExp(`^##[ \\t]+${APPENDIX}[ \\t]*\\n+(?=#{1,2}[ \\t]|\\*AI use:\\*|\\[\\^[^\\]\\s]+\\]:|<!--\\s*simplesaurus:|$(?![\\s\\S]))`, "m"), "");
  return out;
}

// ------------------------------------------------- the oldest form

/** The file with diagrams in the oldest form (a ```text drawing and a
 *  source hidden in a comment) written with the source under the drawing.
 *  The drawing is kept here; `redrawCharts`, run after, makes it today's. */
export function upgradeCharts(md: string): string {
  let out = md;
  for (;;) {
    const old = metaBlocks(out)
      .map((comment) => ({ comment, src: parseComment(comment) }))
      .find((x) => x.src);
    if (!old) return out;
    const { comment, src } = old as { comment: string; src: NonNullable<ReturnType<typeof parseComment>> };
    const block = [...out.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)].find((b) => hash(b[1]!) === src.hash);
    // The hidden source goes either way; with no drawing, so does the diagram.
    const at = out.indexOf(comment);
    out = (out.slice(0, at).trimEnd() + "\n\n" + out.slice(at + comment.length).replace(/^\n+/, "")).replace(/\n+$/, "\n");
    if (!block) continue;
    const start = out.indexOf(block[0]);
    out = out.slice(0, start) + diagramFence(src.kind, src.source, block[1]!) + out.slice(start + block[0].length);
  }
}
