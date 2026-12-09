// Charts in the file, readable and editable in any Markdown editor: no
// hidden source, as diagrams have (format.ts).
//
// A bar chart is its drawing, in a code block marked `bar`. Every bar's
// label and value are written beside it, so the drawing is the source:
//
//   ```bar
//   Postgres │████████████████████████████████████████ 120 ms
//   MySQL    │███████████████████████████████▋         95 ms
//   ```
//
// A line chart's drawing (a code block marked `line`) can't give back its
// values exactly, so its data is a table. For a numbered figure, as
// reports do, in an appendix, captioned with a link to the figure:
//
//   ## Appendix: Data for figures
//
//   *Data for [Figure 3](#fig-build-time).*
//
//   | x | Measured | Ideal |
//   | --- | --- | --- |
//   | 1 | 1 | 1 |
//
// and for a chart without a caption, straight after the drawing. The table
// is the source: change a number in it, anywhere, and the chart is drawn
// again from it (`redrawCharts`, when a file is opened or saved).
//
// A heatmap (a code block marked `heatmap`) keeps its numbers in a table
// the same way, laid out as the drawing is: a row for each row of the
// heatmap, a column for each of its columns.
//
// Files from before 1 December 2026 have charts like other diagrams, a
// ```text block and a hidden source; `upgradeCharts` writes them this way.
//
// A diagram whose drawing can't be read back (a flowchart, a state machine)
// keeps its source in view under it, in the same block (source-line.ts):
//
//   ```flow
//   <the drawing>
//   ── source ──
//   Request -> Cache hit?
//   ```
//
// Files from before December 2026 kept that source hidden at the end of the
// file; `upgradeCharts` writes them this way too, their drawings unchanged.

import { KINDS, render, type DiagramKind } from "./render";
import { blockText, hasSourceLine, splitBlock } from "./source-line";
import { READABLE, sourceOfArt } from "./read-art";
import { strWidth } from "./canvas";
import { RENDERER, hash, parseComment } from "./format";
import { metaBlocks } from "../format/meta";
import { figuresIn, figureRef } from "../figures";
import { parseProgressArt } from "./charts";

export type ChartKind = "bar" | "line" | "progress" | "heatmap";
export const CHART_KINDS: ChartKind[] = ["bar", "line", "progress", "heatmap"];
export const isChartKind = (k: string): k is ChartKind => (CHART_KINDS as string[]).includes(k);

/** Kinds kept in the file as their drawing alone, no hidden source: the
 *  charts, and the diagrams whose drawing can be read back (read-art.ts). */
export const PLAIN_KINDS: DiagramKind[] = [...CHART_KINDS, ...READABLE];
export const isPlainKind = (k: string): k is DiagramKind => (PLAIN_KINDS as string[]).includes(k);

/** Can this drawing be kept without a hidden source? A chart always; a
 *  diagram when its drawing reads back exactly. */
export const plainOk = (kind: DiagramKind, art: string) => isChartKind(kind) || (isPlainKind(kind) && sourceOfArt(kind, art) !== null);

export const APPENDIX = "Appendix: Data for figures";

/** The charts whose data is a table (their drawing can't give it back). */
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

/** The file with every chart drawn again from its source (a table changed
 *  in another editor, a value retyped in a bar chart's drawing). */
export function redrawCharts(md: string): string {
  let out = md;
  for (const c of chartsIn(md).reverse()) {
    // (A diagram read from its drawing draws it as it is; one with its
    // source in view is drawn again only when asked: Edit, or --redraw.)
    if (!c.source || !isChartKind(c.kind) || c.sourced) continue;
    const art = render(c.kind, c.source);
    if (!art || art === c.art) continue;
    out = out.slice(0, c.start) + "```" + c.kind + "\n" + art + "\n```" + out.slice(c.end);
  }
  return out;
}

// --------------------------------------------------------------- writing

/** The file with each diagram that has its source in view as its drawing
 *  alone, in a ```text block: for Markdown given to other tools (export). */
export function drawingsOnly(md: string): string {
  let out = md;
  for (const c of chartsIn(md).reverse()) if (c.sourced) out = out.slice(0, c.start) + "```text\n" + c.art + "\n```" + out.slice(c.end);
  return out;
}

/** A chart's drawing as a block. */
export const chartBlock = (kind: DiagramKind, source: string) => "```" + kind + "\n" + render(kind, source) + "\n```";

/** A new diagram as the file keeps it: a chart as its drawing (a line
 *  chart with a table of its data after it), a diagram whose drawing reads
 *  back as its drawing, any other with its source under its drawing. Null
 *  if the source draws nothing. */
export function diagramMarkdown(kind: DiagramKind, source: string): { art: string; markdown: string } | null {
  const art = render(kind, source);
  if (!art) return null;
  if (plainOk(kind, art)) return { art, markdown: chartBlock(kind, source) + (hasTable(kind) ? `\n\n${chartTable(kind, source)}` : "") };
  return { art, markdown: diagramFence(kind, source) };
}

/** A diagram as a block: its drawing alone when that reads back (a chart,
 *  a tree…), otherwise its drawing and its source under it. `art`: its
 *  drawing, if not today's from its source (kept as it was). */
export function diagramFence(kind: DiagramKind, source: string, art = render(kind, source)): string {
  if (art === render(kind, source) && plainOk(kind, art)) return chartBlock(kind, source);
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
  let out = (md.slice(0, from).trimEnd() + "\n\n" + md.slice(c.table.end).replace(/^\n+/, "")).replace(/\n{3,}/g, "\n\n");
  out = out.replace(new RegExp(`^##[ \\t]+${APPENDIX}[ \\t]*\\n+(?=#{1,2}[ \\t]|\\*AI use:\\*|\\[\\^[^\\]\\s]+\\]:|<!--\\s*simplesaurus:|$(?![\\s\\S]))`, "m"), "");
  return out;
}

// ------------------------------------------------- charts in the old form

/** A diagram in the old form that can lose its hidden source: its drawing
 *  is today's from its source, or an older renderer's not edited by hand
 *  (drawn again first), and that drawing reads back. */
function upgradable(md: string, src: NonNullable<ReturnType<typeof parseComment>>): boolean {
  const block = [...md.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)].find((b) => hash(b[1]) === src.hash);
  if (!block) return false;
  const art = render(src.kind, src.source);
  const untouched = block[1] === art || src.renderer < RENDERER;
  return untouched && sourceOfArt(src.kind, art) !== null;
}

/** The file with charts in the old form (```text and a hidden source) in
 *  this one: `bar`/`line` blocks, a line chart's data in a table. Run when
 *  a file is read. */
export function upgradeCharts(md: string): string {
  let out = md;
  // A figure's data under its chart (as the command writes a new one, or
  // after a caption was added) goes to the appendix.
  for (;;) {
    const c = chartsIn(out).find((x) => x.figure && x.table && !x.table.caption);
    if (!c) break;
    const table = c.table!.md;
    out = addChartData(removeChartData(out, c), c.figure!, table);
  }
  for (;;) {
    const old = metaBlocks(out)
      .map((comment) => ({ comment, src: parseComment(comment) }))
      .find((x) => x.src);
    if (!old) return out;
    const { comment, src } = old as { comment: string; src: NonNullable<ReturnType<typeof parseComment>> };
    const block = [...out.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)].find((b) => hash(b[1]) === src.hash);
    // The hidden source goes either way; with no drawing, so does the chart.
    const at = out.indexOf(comment);
    out = (out.slice(0, at).trimEnd() + "\n\n" + out.slice(at + comment.length).replace(/^\n+/, "")).replace(/\n+$/, "\n");
    if (!block) continue;
    const start = out.indexOf(block[0]);
    // A chart, or a drawing that reads back, as its drawing; any other with
    // its source in view under its drawing, kept as it was.
    const plain = isPlainKind(src.kind) && (isChartKind(src.kind) || upgradable(out.slice(0, start) + block[0], src));
    out = out.slice(0, start) + (plain ? chartBlock(src.kind, src.source) : diagramFence(src.kind, src.source, block[1]!)) + out.slice(start + block[0].length);
    if (!hasTable(src.kind)) continue;
    const c = chartsIn(out).find((x) => x.start === start)!;
    const table = chartTable(src.kind, src.source);
    if (c.figure) out = addChartData(out, c.figure, table);
    else out = out.slice(0, c.end) + "\n\n" + table + out.slice(c.end);
  }
}
