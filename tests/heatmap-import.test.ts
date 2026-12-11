// @vitest-environment jsdom
// The heatmap (src/diagrams/charts.ts `heatChart`, kept in the file as its
// drawing with its source under it; older files have its numbers in a
// table: chart-file.ts), and chart data from outside
// (diagrams/import-data.ts): a CSV file's cells, a Google Sheets link's
// address as CSV, and the credit a chart gives the link its data came from
// (diagrams/credit.ts).
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => ({ url: "https://docs.google.com/spreadsheets/d/abc123/edit", authors: [], title: "Sign-ups", source: "page" })) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { diagrams, findLinks, insertDiagram, setDiagramCaption, updateDiagram, captionWords, diagramFigure } from "../src/diagrams/plugin";
import { KINDS, diagramWarnings, render } from "../src/diagrams/render";
import { strWidth } from "../src/diagrams/canvas";
import { chartsIn, diagramFence, heatSource, heatTable, redrawCharts, tableCells } from "../src/diagrams/chart-file";
import { parseDelimited, plainNumber, sourceFromCells, tableLink } from "../src/diagrams/import-data";
import { creditChart } from "../src/diagrams/credit";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin } from "../src/review/plugin";
import { figurePlugin } from "../src/figure-plugin";
import { forEditor, metaToEnd } from "../src/format/meta";
import { lines } from "./gen/diagrams";
import { RUNS } from "./gen/runs";

const HEAT = "x: 9am, 12pm, 3pm\nMon: 3, 8, 12\nTue: 4, 9, 14\nSat: 0, 2, 5";

describe("a heatmap", () => {
  it("is a row for each row, a column for each column, and a darker cell for a larger number", () => {
    expect(render("heatmap", HEAT)).toBe(["Mon │░░░░░▓▓▓▓▓█████", "Tue │▒▒▒▒▒▓▓▓▓▓█████", "Sat │░░░░░░░░░░▒▒▒▒▒", "    └───────────────", "     9am  12pm 3pm", "", "     ░ from 0   ▒ from 3.5   ▓ from 7   █ from 10.5 to 14"].join("\n"));
  });

  it("shows where a row has no number, and says so", () => {
    const gaps = "x: Q1, Q2, Q3\nNorth: 1, , 3\nSouth: 5, n/a, 5\nWest: 7";
    expect(render("heatmap", gaps).split("\n").slice(0, 3)).toEqual(["North │░░░···▒▒▒", "South │▓▓▓···▓▓▓", "West  │███······"]);
    expect(diagramWarnings("heatmap", gaps)).toEqual(["“South” has a value that isn't a number, drawn as ·.", "“West” has 1 values for 3 columns."]);
  });

  it("with every number the same is one shade, named", () => {
    expect(render("heatmap", "x: a, b\nOne: 4, 4").split("\n").at(-1)).toBe("     █ 4");
  });

  it("warns when it is wider than 80 characters", () => {
    const wide = `x: ${Array.from({ length: 30 }, (_, i) => `w${i}`).join(", ")}\nRow: ${Array.from({ length: 30 }, (_, i) => i).join(", ")}`;
    expect(diagramWarnings("heatmap", wide)[0]).toMatch(/^The heatmap is \d+ characters wide, more than 80/);
    expect(diagramWarnings("heatmap", KINDS.find((k) => k.kind === "heatmap")!.example)).toEqual([]);
  });

  it("is kept as its drawing with its source under it, and is drawn again when a number in the source changes", () => {
    const md = `# R\n\n${diagramFence("heatmap", HEAT)}\n\nAfter.\n`;
    expect(md).toContain("```heatmap\n" + render("heatmap", HEAT) + "\n── source ──\n" + HEAT + "\n```");
    expect(chartsIn(md)).toMatchObject([{ kind: "heatmap", source: HEAT, sourced: true, table: null }]);
    expect(redrawCharts(md)).toBe(md);
    const next = HEAT.replace("3, 8, 12", "3, 8, 1");
    expect(redrawCharts(md.replace(HEAT, next))).toBe(`# R\n\n${diagramFence("heatmap", next)}\n\nAfter.\n`);
  });

  it("in an older file has its numbers in a table laid out as it is drawn: read as its source, written under the drawing once, and removed", () => {
    expect(heatTable(HEAT)).toBe(["|     | 9am | 12pm | 3pm |", "| :-- | :-- | :--- | :-- |", "| Mon | 3   | 8    | 12  |", "| Tue | 4   | 9    | 14  |", "| Sat | 0   | 2    | 5   |"].join("\n"));
    expect(heatSource(tableCells(heatTable(HEAT)))).toBe(HEAT);
    const md = `# R\n\n\`\`\`heatmap\n${render("heatmap", HEAT)}\n\`\`\`\n\n${heatTable(HEAT)}\n\nAfter.\n`;
    expect(chartsIn(md)[0]).toMatchObject({ kind: "heatmap", source: HEAT, figure: null, sourced: false });
    const now = `# R\n\n${diagramFence("heatmap", HEAT)}\n\nAfter.\n`;
    expect([redrawCharts(md), redrawCharts(now)]).toEqual([now, now]);
    // A number changed in the table before then is the number it is drawn from.
    expect(redrawCharts(md.replace("| 12  |", "| 1   |"))).toBe(`# R\n\n${diagramFence("heatmap", HEAT.replace("3, 8, 12", "3, 8, 1"))}\n\nAfter.\n`);
  });

  it("law: whatever its numbers, every row is as wide as the axis, a larger number is never lighter, and an older file's table of it draws it again", () => {
    const shades = "░▒▓█";
    fc.assert(
      fc.property(lines, ({ source }) => {
        const art = render("heatmap", source);
        if (!art) return;
        const rows = art.split("\n");
        const axis = rows.findIndex((r) => r.includes("└"));
        const width = strWidth(rows[axis]!);
        for (const r of rows.slice(0, axis)) expect(strWidth(r)).toBe(width);
        expect(render("heatmap", heatSource(tableCells(heatTable(source))))).toBe(art);
        // Each cell's shade against its number.
        const cells = tableCells(heatTable(source));
        const cw = (width - rows[axis]!.indexOf("└") - 1) / (cells[0]!.length - 1);
        const seen: { value: number; shade: number }[] = [];
        cells.slice(1).forEach((r, i) => {
          const drawn = [...rows[i]!.slice(rows[i]!.indexOf("│") + 1)];
          r.slice(1).forEach((c, j) => {
            const shade = shades.indexOf(drawn[j * cw] ?? "");
            if (/^-?\d+(\.\d+)?$/.test(c) && shade >= 0) seen.push({ value: Number(c), shade });
          });
        });
        seen.sort((a, b) => a.value - b.value || a.shade - b.shade);
        expect(seen.map((s) => s.shade)).toEqual(seen.map((s) => s.shade).sort((a, b) => a - b));
      }),
      { numRuns: Math.max(50, Math.round(RUNS / 2)) },
    );
  });
});

describe("reading a file's cells", () => {
  it("reads CSV with quoted cells, a quote written twice, and a line break in a cell", () => {
    expect(parseDelimited('Region,"Sales, total",Note\r\nNorth,"1,200","said ""fine"""\r\nSouth,900,"two\nlines"\r\n')).toEqual([
      ["Region", "Sales, total", "Note"],
      ["North", "1,200", 'said "fine"'],
      ["South", "900", "two lines"],
    ]);
  });

  it("reads tabs, and semicolons where a comma is the decimal point", () => {
    expect(parseDelimited("a\tb\n1\t2\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(parseDelimited("Monat;Wert\nJan;1,5\n")).toEqual([["Monat", "Wert"], ["Jan", "1,5"]]);
  });

  it("leaves out empty rows and columns, and a byte-order mark", () => {
    expect(parseDelimited("﻿a,,b\n,,\n1,,2\n")).toEqual([["a", "b"], ["1", "2"]]);
  });

  it("reads a number as a spreadsheet shows one", () => {
    expect(["1,234.5", "$12", "45%", "1 200", "-3", "2e3", "1,5", "n/a", ""].map(plainNumber)).toEqual(["1234.5", "12", "45", "1200", "-3", "2e3", null, null, null]);
  });
});

describe("a chart's source from a table", () => {
  const cells = [["Month", "North", "South"], ["Jan", "1,200", "$300"], ["Feb", "1,500", "45%"]];

  it("a line chart: the first column the x values, each other column a series", () => {
    expect(sourceFromCells("line", cells)).toBe("x: Jan, Feb\nNorth: 1200, 1500\nSouth: 300, 45");
  });

  it("a heatmap: the heading row its columns, each other row a row", () => {
    expect(sourceFromCells("heatmap", cells)).toBe("x: North, South\nJan: 1200, 300\nFeb: 1500, 45");
  });

  it("a bar chart: labels and values, the heading row left out, the unit kept", () => {
    expect(sourceFromCells("bar", [["Database", "Time"], ["Postgres", "120 ms"], ["My, SQL", "$95"]])).toBe("Postgres: 120 ms\nMy SQL: 95");
  });

  it("a table with no heading row gets headings 1, 2, 3", () => {
    expect(sourceFromCells("line", [["2024", "5", "6"], ["2025", "7", "8"]])).toBe("x: 2024, 2025\n1: 5, 7\n2: 6, 8");
  });

  it("is nothing when there is nothing to draw", () => {
    expect(sourceFromCells("line", [])).toBe("");
    expect(sourceFromCells("heatmap", [["only"], ["one column"]])).toBe("");
    expect(sourceFromCells("line", [["Month", "North"]])).toBe("");
  });

  it("is drawn without a warning", () => {
    for (const kind of ["line", "heatmap"] as const) expect(diagramWarnings(kind, sourceFromCells(kind, cells))).toEqual([]);
  });
});

describe("a link to a table", () => {
  const ID = "1AbC_d-EfGh";

  it("a Google Sheets link becomes that tab as CSV", () => {
    expect(tableLink(`https://docs.google.com/spreadsheets/d/${ID}/edit?gid=42#gid=42`)).toEqual({
      fetch: `https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=42`,
      cite: `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=42#gid=42`,
      google: true,
    });
    expect(tableLink(`https://docs.google.com/spreadsheets/d/${ID}/edit?usp=sharing`)?.fetch).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv`);
  });

  it("takes a part of the sheet: the range given, or the one the link names", () => {
    expect(tableLink(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7`, " A1:D12 ")?.fetch).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=7&range=A1%3AD12`);
    expect(tableLink(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7&range=B2:C9`)?.fetch).toBe(`https://docs.google.com/spreadsheets/d/${ID}/export?format=csv&gid=7&range=B2%3AC9`);
    // The range typed wins over the link's.
    expect(tableLink(`https://docs.google.com/spreadsheets/d/${ID}/edit#gid=7&range=B2:C9`, "A1:A3")?.fetch).toContain("range=A1%3AA3");
  });

  it("a sheet published to the web is fetched as it is published", () => {
    expect(tableLink("https://docs.google.com/spreadsheets/d/e/2PACX-1vT_x/pubhtml?gid=3&single=true")?.fetch).toBe("https://docs.google.com/spreadsheets/d/e/2PACX-1vT_x/pub?output=csv&gid=3&single=true");
  });

  it("any other link is fetched as it is, and what isn't a web address is refused", () => {
    expect(tableLink("https://example.org/data/sales.csv")).toEqual({ fetch: "https://example.org/data/sales.csv", cite: "https://example.org/data/sales.csv", google: false });
    for (const bad of ["", "sales.csv", "file:///etc/passwd", "javascript:alert(1)"]) expect(tableLink(bad), bad).toBeNull();
  });
});

// ------------------------------------------------------------ in the editor

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, forEditor(markdown));
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const }));
    })
    .use(commonmark)
    .use(gfm)
    .use(reviewSchema)
    .use(reviewPlugin())
    .use(figurePlugin)
    .use(diagrams(() => {}))
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, md: () => metaToEnd(e.action(getMarkdown())) };
}
const atEnd = (view: Awaited<ReturnType<typeof editor>>["view"]) => view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));
const SHEET = "https://docs.google.com/spreadsheets/d/abc123/edit";

describe("a heatmap in the editor", () => {
  it("is saved as its drawing with its source under it and no table, and the dialog's changes are written there", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    insertDiagram(a.view, "heatmap", HEAT);
    expect(a.md()).toBe(`Before.\n\n${diagramFence("heatmap", HEAT)}\n`);
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ kind: "heatmap", source: HEAT, sourced: true, handEdited: false });
    const next = "x: a, b\nOne: 1, 2\nTwo: 3, 4";
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "heatmap", next);
    expect(a.md()).toBe(`Before.\n\n${diagramFence("heatmap", next)}\n`);
  });

  it("from an older file, with its table, is opened as its drawing with the table's numbers as its source, the table gone", async () => {
    const a = await editor(`Before.\n\n\`\`\`heatmap\n${render("heatmap", HEAT)}\n\`\`\`\n\n${heatTable(HEAT)}\n\nAfter.\n`);
    expect(a.md()).toBe(`Before.\n\n${diagramFence("heatmap", HEAT)}\n\nAfter.\n`);
  });
});

describe("crediting a chart's imported data", () => {
  it("a chart with a caption says where its data is from in the caption, and the link is in the references", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    const at = insertDiagram(a.view, "heatmap", HEAT);
    setDiagramCaption(a.view, at, "Sign-ups by hour");
    creditChart(a.view, at, "Sign-ups by hour", SHEET);
    await new Promise((r) => setTimeout(r));
    const md = a.md();
    expect(md).toMatch(/^\*Figure 1\.\* Sign-ups by hour\. Data from \[\^[a-z0-9-]+\]\.$/m);
    const key = /Data from \[\^([a-z0-9-]+)\]/.exec(md)![1]!;
    expect(md).toMatch(new RegExp(`^\\[\\^${key}\\]: .*docs\\.google\\.com/spreadsheets/d/abc123`, "m"));
    // The citation reads as the styles write a credit: "Smith (2024)", not "(Smith, 2024)".
    let narrative = false;
    a.view.state.doc.descendants((n) => void (narrative ||= n.type.name === "footnote_reference" && n.marks.some((m) => m.type.name === "cite_narrative")));
    expect(narrative).toBe(true);
    // Its source is still the one under its drawing.
    expect(md).toContain(`${diagramFence("heatmap", HEAT)}\n\n*Figure 1.* Sign-ups by hour.`);
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ kind: "heatmap", source: HEAT });
  });

  it("the caption keeps its credit when the chart is edited, and the dialog shows only its words", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    const at = insertDiagram(a.view, "bar", "A: 1\nB: 2");
    setDiagramCaption(a.view, at, "Two bars");
    creditChart(a.view, at, "Two bars", SHEET);
    await new Promise((r) => setTimeout(r));
    expect(captionWords(diagramFigure(a.view.state.doc, at)!.caption)).toBe("Two bars");
    setDiagramCaption(a.view, at, "Two bars, renamed");
    expect(a.md()).toMatch(/^\*Figure 1\.\* Two bars, renamed\. Data from \[\^[a-z0-9-]+\]\.$/m);
  });

  it("a chart with no caption gets a line under it, once, however often its data is imported", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    const at = insertDiagram(a.view, "line", "x: 1, 2\nS: 3, 4");
    creditChart(a.view, at, "", SHEET);
    await new Promise((r) => setTimeout(r));
    creditChart(a.view, at, "", SHEET);
    await new Promise((r) => setTimeout(r));
    const md = a.md();
    expect(md.match(/^Data from \[\^/gm)).toHaveLength(1);
    expect(md.match(/^\[\^[a-z0-9-]+\]: /gm)).toHaveLength(1);
    // Straight under the chart, which keeps its source under its drawing.
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ kind: "line", source: "x: 1, 2\nS: 3, 4", sourced: true });
    expect(md).toContain(`${diagramFence("line", "x: 1, 2\nS: 3, 4")}\n\nData from [^`);
  });
});
