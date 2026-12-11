// Laws of charts (src/diagrams/charts.ts and chart-file.ts). A chart is
// text in the file, read in any Markdown viewer, with nothing hidden: its
// drawing, and its source under it in the same block. The source is what
// the chart is, so a drawing must show each value as it was written and in
// proportion, and a chart must be drawn again from its source wherever the
// two differ. Older files keep a chart as its drawing alone (a bar or
// progress chart, read back out of the drawing) or with its numbers in a
// table (a line chart): what is read back from a drawing or a table must
// be the source that drew it, or a chart would change, or lose a bar, when
// its file is written the new way. tests/diagrams.test.ts and tests/chart-file.test.ts check the
// charts someone thought of; here fast-check makes the charts
// (tests/gen/diagrams.ts) and the documents around them.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { render, type DiagramKind } from "../src/diagrams/render";
import { strWidth } from "../src/diagrams/canvas";
import { BAR_WIDTH, LINE_HEIGHT, PROGRESS_WIDTH, parseProgressArt } from "../src/diagrams/charts";
import { chartsIn, diagramFence, drawnChartSource, lineTable, parseBarArt, redrawCharts, tableCells, tableSource } from "../src/diagrams/chart-file";
import { bars, label, layers, lines, progress, timeline, tree } from "./gen/diagrams";
import { columns, count, untidy } from "./gen/drawings";
import { RUNS } from "./gen/runs";

// A document of several charts is drawn and read many times over.
const fewer = Math.max(20, Math.round(RUNS / 5));

const rowsOf = (art: string) => art.split("\n");
type Drawn = { kind: DiagramKind; source: string };
const chart: fc.Arbitrary<Drawn> = fc.oneof(
  bars.map((t) => ({ kind: "bar" as const, source: t.source })),
  progress.map((t) => ({ kind: "progress" as const, source: t.source })),
  lines.map((t) => ({ kind: "line" as const, source: t.source })),
);
/** The diagrams older files keep like charts, as their drawing alone. */
const plain: fc.Arbitrary<Drawn> = fc.oneof(tree.map((t) => ({ kind: "tree" as const, source: t.source })), layers.map((t) => ({ kind: "layers" as const, source: t.source })), timeline.map((t) => ({ kind: "timeline" as const, source: t.source })));

/** A chart as it is in a file: its drawing, and its source under it. */
const inFile = (d: Drawn) => diagramFence(d.kind, d.source);
/** A chart as it is in an older file: its drawing alone, and under a line
 *  chart the table of its data. */
const drawingOnly = (d: Drawn) => "```" + d.kind + "\n" + render(d.kind, d.source) + "\n```";
const inOlderFile = (d: Drawn) => drawingOnly(d) + (d.kind === "line" ? `\n\n${lineTable(d.source)}` : "");
/** An older file's chart as it is written today: with its source under
 *  it, unless nothing was drawn (a tree of one name reads back as itself). */
const converted = (d: Drawn) => (d.kind !== "line" && render(d.kind, d.source) === d.source ? drawingOnly(d) : inFile(d));
/** A document: paragraphs and charts, a blank line between. */
const fileOf = (blocks: string[]) => blocks.join("\n\n") + "\n";
const paragraph = fc.array(label, { minLength: 1, maxLength: 6 }).map((w) => w.join(" "));

describe("the laws of drawing charts", () => {
  it("a bar chart has a line for each bar: its label, the bar from one column for all of them, and its value as written after forty columns; a bigger value never has a shorter bar, the biggest fills the forty, nothing or less is empty, and anything more is never empty", () => {
    const eighths = (bar: string) => [...bar].reduce((n, ch) => n + (ch === "█" ? 8 : "▏▎▍▌▋▊▉".indexOf(ch) + 1), 0);
    fc.assert(
      fc.property(bars, ({ source, rows: wanted }) => {
        const art = render("bar", source);
        expect(untidy(art)).toEqual([]);
        const edge = Math.max(...wanted.map((r) => strWidth(r.label))) + 1;
        const drawn = rowsOf(art).map((row) => {
          const cols = columns(row);
          const bar = cols.slice(edge + 1, edge + 1 + BAR_WIDTH).join("");
          return { label: cols.slice(0, edge).join("").trimEnd(), edge: cols[edge], bar: /^█*[▏▎▍▌▋▊▉]? *$/.test(bar) ? eighths(bar.trimEnd()) : -1, value: cols.slice(edge + 1 + BAR_WIDTH).join("") };
        });
        expect(drawn.map((d) => ({ ...d, bar: d.bar >= 0 }))).toEqual(wanted.map((r) => ({ label: r.label, edge: "│", bar: true, value: ` ${r.written}${r.unit ? ` ${r.unit}` : ""}` })));
        const biggest = Math.max(...wanted.map((r) => r.value));
        const lengths = wanted.map((r, i) => ({ value: r.value, length: drawn[i]?.bar ?? -1 }));
        // In the order of their values, the bars are in the order of their lengths.
        const byValue = [...lengths].sort((a, b) => a.value - b.value || a.length - b.length);
        expect(byValue.map((b) => b.length)).toEqual(byValue.map((b) => b.length).sort((a, b) => a - b));
        expect(lengths.filter((b) => (b.value <= 0 ? b.length !== 0 : b.length === 0 || (b.value === biggest && b.length !== BAR_WIDTH * 8)))).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("a progress chart has two lines for each bar: its label and twenty cells, then its value as written; anything started shows a cell, and only what is finished is full", () => {
    fc.assert(
      fc.property(progress, ({ source, rows: wanted }) => {
        const art = render("progress", source);
        expect(untidy(art)).toEqual([]);
        const rows = rowsOf(art);
        const edge = Math.max(...wanted.map((r) => strWidth(r.label))) + 1;
        const drawn = wanted.map((r, i) => {
          const cols = columns(rows[2 * i] ?? "");
          const bar = cols.slice(edge).join("");
          const full = /^│█*░*│$/.test(bar) && strWidth(bar) === PROGRESS_WIDTH + 2 ? count(bar, "█") : -1;
          return { label: cols.slice(0, edge).join("").trimEnd(), none: full === 0, all: full === PROGRESS_WIDTH, bar: full >= 0, value: (rows[2 * i + 1] ?? "").trim().startsWith(r.text) };
        });
        expect(drawn).toEqual(wanted.map((r) => ({ label: r.label, none: r.done <= 0, all: r.done >= 1, bar: true, value: true })));
        expect(rows.length).toBe(2 * wanted.length);
      }),
      { numRuns: RUNS },
    );
  });

  it("a line chart has twelve rows over one axis, a tick on the axis and a label under it for each x, a marker over the tick of every value and nowhere else, and every series named under the chart", () => {
    fc.assert(
      fc.property(lines, ({ source, xs, series }) => {
        const art = render("line", source);
        expect(untidy(art)).toEqual([]);
        const rows = rowsOf(art);
        const plot = rows.slice(0, LINE_HEIGHT).map(columns);
        const axis = columns(rows[LINE_HEIGHT] ?? "");
        const origin = axis.indexOf("└");
        const ticks = axis.flatMap((c, i) => (c === "┬" ? [i] : []));
        const marked = new Set(plot.flatMap((row) => row.flatMap((c, i) => (c !== "" && "●○◆▲■✕◉".includes(c) ? [i] : []))));
        const legend = rows[LINE_HEIGHT + 3] ?? "";
        expect({
          rows: rows.length,
          axis: plot.every((row) => "│┤".includes(row[origin] ?? " ")),
          ticks: ticks.length,
          // The labels in order, none run into the next.
          labels: (rows[LINE_HEIGHT + 1] ?? "").trim().split(/\s+/),
          marked: [...marked].sort((a, b) => a - b),
          gap: rows[LINE_HEIGHT + 2],
          named: series.filter((s) => !legend.includes(s.name)),
        }).toEqual({ rows: LINE_HEIGHT + 4, axis: true, ticks: xs.length, labels: xs, marked: ticks.filter((_, i) => series.some((s) => (s.values[i] ?? "") !== "")), gap: "", named: [] });
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the laws of charts in a file", () => {
  it("a bar or progress chart's drawing, all an older file has of it, is read back as its source, numbers and units as written", () => {
    fc.assert(
      fc.property(bars, progress, (b, p) => {
        const [bar, prog] = [render("bar", b.source), render("progress", p.source)];
        expect([parseBarArt(bar), drawnChartSource("bar", bar), parseProgressArt(prog), drawnChartSource("progress", prog)]).toEqual([b.source, b.source, p.source, p.source]);
      }),
      { numRuns: RUNS },
    );
  });

  it("a line chart's table, as an older file has it, holds its values as written, and gives the source back", () => {
    fc.assert(
      fc.property(lines, ({ source, xs, series }) => {
        const table = lineTable(source);
        const rows = table.split("\n");
        // A row for each x under the heading and its rule, every row as wide as the others.
        expect([tableSource(tableCells(table)), rows.length, tableCells(table)[0], new Set(rows.map(strWidth)).size]).toEqual([source, xs.length + 2, ["x", ...series.map((s) => s.name)], 1]);
      }),
      { numRuns: RUNS },
    );
  });

  it("every chart and diagram in a document is found, in order, with its source and the drawing over it; and drawing them again changes nothing", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(paragraph, plain, chart), { minLength: 1, maxLength: 6 }), (blocks) => {
        const md = fileOf(blocks.map((b) => (typeof b === "string" ? b : inFile(b))));
        const found = chartsIn(md);
        expect(found.map((c) => ({ kind: c.kind, source: c.source }))).toEqual(blocks.filter((b) => typeof b !== "string"));
        expect(found.map((c) => [c.sourced, c.art, md.slice(c.start, c.end)])).toEqual(found.map((c) => [true, render(c.kind, c.source), "```" + c.kind + "\n" + c.art + "\n── source ──\n" + c.source + "\n```"]));
        expect(redrawCharts(md)).toBe(md);
      }),
      { numRuns: fewer },
    );
  });

  it("an older document, its charts and diagrams kept as drawings alone and its line charts' numbers in tables, is read with the same sources and written once in today's form, the tables gone; doing it again changes nothing", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(paragraph, plain, chart), { minLength: 1, maxLength: 6 }), (blocks) => {
        const older = fileOf(blocks.map((b) => (typeof b === "string" ? b : inOlderFile(b))));
        const today = fileOf(blocks.map((b) => (typeof b === "string" ? b : inFile(b))));
        const once = fileOf(blocks.map((b) => (typeof b === "string" ? b : converted(b))));
        const found = chartsIn(older);
        expect(found.map((c) => ({ kind: c.kind, source: c.source, sourced: c.sourced }))).toEqual(blocks.filter((b) => typeof b !== "string").map((b) => ({ ...b, sourced: false })));
        expect(found.map((c) => older.slice(c.start, c.end))).toEqual(found.map((c) => "```" + c.kind + "\n" + c.art + "\n```"));
        expect([redrawCharts(older), redrawCharts(today)]).toEqual([once, today]);
      }),
      { numRuns: fewer },
    );
  });

  it("a chart whose source was changed, or whose drawing was changed by hand, or that has no drawing yet, is drawn from its source, where it is; the rest of the document stays as it was, and drawing again changes nothing more", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(paragraph, plain, chart), { maxLength: 3 }), fc.nat({ max: 3 }), bars, bars, lines, lines, progress, (others, at, bar, newBar, line, newLine, prog) => {
        // The bar chart: another source under its drawing.
        const sourceChanged = "```bar\n" + render("bar", bar.source) + "\n── source ──\n" + newBar.source + "\n```";
        // The line chart: another chart's drawing over its source.
        const drawingChanged = "```line\n" + render("line", line.source) + "\n── source ──\n" + newLine.source + "\n```";
        // The progress chart: its source alone.
        const notDrawn = "```progress\n── source ──\n" + prog.source + "\n```";
        const stale = [sourceChanged, drawingChanged, notDrawn];
        const fresh = [diagramFence("bar", newBar.source), diagramFence("line", newLine.source), diagramFence("progress", prog.source)];
        const around = others.map((b) => (typeof b === "string" ? b : inFile(b)));
        const file = (charts: string[]) => fileOf([...around.slice(0, at), ...charts, ...around.slice(at)]);
        const once = redrawCharts(file(stale));
        expect([once, redrawCharts(once)]).toEqual([file(fresh), file(fresh)]);
      }),
      { numRuns: fewer },
    );
  });

  it("an older chart whose data was changed is written from the data as it now is: a value typed over in a bar chart's drawing, another table under a line chart's; the rest of the document stays as it was, and drawing again changes nothing more", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(paragraph, plain), { maxLength: 3 }), fc.nat({ max: 3 }), bars, lines, lines, (others, at, bar, line, newLine) => {
        // The bar chart: the first bar's value typed over in the drawing.
        const row = bar.rows[0];
        const typed = `${row?.label}: 7 new`;
        const drawn = render("bar", bar.source).split("\n");
        const was = ` ${row?.written}${row?.unit ? ` ${row.unit}` : ""}`;
        drawn[0] = (drawn[0] ?? "").slice(0, -was.length) + " 7 new";
        const barNow = [typed, ...bar.source.split("\n").slice(1)].join("\n");
        // The line chart: another table under its drawing.
        const stale = ["```bar\n" + drawn.join("\n") + "\n```", drawingOnly({ kind: "line", source: line.source }) + "\n\n" + lineTable(newLine.source)];
        const fresh = [diagramFence("bar", barNow), diagramFence("line", newLine.source)];
        const around = others.map((b) => (typeof b === "string" ? b : inOlderFile(b)));
        const aroundNow = others.map((b) => (typeof b === "string" ? b : converted(b)));
        const file = (blocks: string[], charts: string[]) => fileOf([...blocks.slice(0, at), ...charts, ...blocks.slice(at)]);
        const once = redrawCharts(file(around, stale));
        expect([once, redrawCharts(once)]).toEqual([file(aroundNow, fresh), file(aroundNow, fresh)]);
      }),
      { numRuns: fewer },
    );
  });
});
