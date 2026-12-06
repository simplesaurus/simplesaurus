// Charts as plain Markdown (src/diagrams/chart-file.ts): a bar chart is its
// drawing; a line chart's data is a table, in the appendix for a figure.
import { describe, expect, it } from "vitest";
import { diagramFence, addChartData, drawnChartSource, chartBlock, chartsIn, lineTable, parseBarArt, redrawCharts, removeChartData, tableCells, tableSource, upgradeCharts } from "../src/diagrams/chart-file";
import { render } from "../src/diagrams/render";
import { makeComment } from "../src/diagrams/format";
import { diagramCaption, renumberFigures } from "../src/figures";
import { metaToEnd } from "../src/format/meta";

const BAR = "Postgres: 120 ms\nMySQL: 95 ms\nSQL Server: 1,400.5 ms\nOracle: 0.001";
const LINE = "x: 1, 2, 4, 8, 16\nMeasured: 1, 1.9, 3.4, 5.8, 8.1\nIdeal: 1, 2, 4, 8, 16";

describe("a progress chart", () => {
  const P = "Design: 100%\nBuild: 7/10 tasks\nDocs: 2 of 3";
  it("is read back from its drawing exactly", () => {
    expect(drawnChartSource("progress", render("progress", P))).toBe(P);
  });
  it("is drawn again when a value is retyped under its bar, a stale percent dropped", () => {
    const md = `# R\n\n${chartBlock("progress", P)}\n`;
    const edited = md.replace("7/10 tasks · 70%", "9/10 tasks · 70%");
    expect(chartsIn(edited)[0].source).toContain("Build: 9/10 tasks");
    expect(redrawCharts(edited)).toBe(`# R\n\n${chartBlock("progress", P.replace("7/10", "9/10"))}\n`);
  });
  it("isn't one when a bar has no value under it", () => {
    expect(drawnChartSource("progress", "A │███░│")).toBeNull();
  });
});

describe("a bar chart", () => {
  it("draws a value far below the biggest as a sliver, never as nothing, and reads it back", () => {
    const src = "Pancreas: 2325.26\nAdrenal_Gland: 0.473212\nNone: 0";
    const art = render("bar", src);
    expect(art.split("\n").map((l) => l.split("│")[1]!.trimEnd().replace(/ [\d.]+$/, "").trimEnd())).toEqual(["█".repeat(40), "▏", ""]);
    expect(drawnChartSource("bar", art)).toBe(src);
  });

  it("is read back from its drawing exactly, units and number formats too", () => {
    expect(parseBarArt(render("bar", BAR))).toBe(BAR);
    expect(render("bar", parseBarArt(render("bar", BAR))!)).toBe(render("bar", BAR));
  });

  it("is drawn again when a value is retyped in its drawing", () => {
    const md = `# R\n\n${chartBlock("bar", BAR)}\n`;
    const edited = md.replace("120 ms", "240 ms");
    const [c] = chartsIn(edited);
    expect(c.source).toContain("Postgres: 240 ms");
    expect(redrawCharts(edited)).toBe(`# R\n\n${chartBlock("bar", BAR.replace("120", "240"))}\n`);
  });

  it("isn't one when a line isn't a bar", () => {
    expect(parseBarArt("just some text")).toBeNull();
  });
});

describe("a line chart's table", () => {
  it("holds the values as written, and gives the source back", () => {
    const t = lineTable(LINE);
    expect(t).toBe("| x  | Measured | Ideal |\n| :- | :------- | :---- |\n| 1  | 1        | 1     |\n| 2  | 1.9      | 2     |\n| 4  | 3.4      | 4     |\n| 8  | 5.8      | 8     |\n| 16 | 8.1      | 16    |");
    expect(tableSource(tableCells(t))).toBe(LINE);
  });

  it("keeps a gap as an empty cell", () => {
    const src = "x: a, b, c\nS: 1, , 3";
    expect(tableSource(tableCells(lineTable(src)))).toBe(src);
  });

  it("sits under a chart without a caption", () => {
    const md = `# R\n\n${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n\nAfter.\n`;
    const [c] = chartsIn(md);
    expect(c).toMatchObject({ kind: "line", source: LINE, figure: null });
    expect(c.table!.caption).toBeNull();
  });
});

describe("a line chart that is a figure", () => {
  const withFigure = () => {
    const body = `# R\n\nAs [Figure 1](#fig-build-time) shows.\n\n${chartBlock("line", LINE)}\n\n${diagramCaption("fig-build-time", "Build time by cache size")}\n\n## Findings\n\nText.\n\n[^a]: A source.\n`;
    return renumberFigures(metaToEnd(addChartData(metaToEnd(body), "fig-build-time", lineTable(LINE))));
  };

  it("has its data in the appendix, captioned with a link to it", () => {
    const md = withFigure();
    expect(md).toContain("## Findings\n\nText.\n\n## Appendix: Data for figures\n\n*Data for [Figure 1](#fig-build-time).*\n\n| x  | Measured | Ideal |");
    expect(md.indexOf("## Appendix")).toBeLessThan(md.indexOf("[^a]: A source."));
    const [c] = chartsIn(md);
    expect(c).toMatchObject({ figure: "fig-build-time", source: LINE });
    expect(c.table!.caption).not.toBeNull();
  });

  it("is drawn again from its table when a number changes", () => {
    const md = withFigure().replace("| 16 | 8.1      | 16    |", "| 16 | 12       | 16    |");
    const redrawn = redrawCharts(md);
    expect(chartsIn(redrawn)[0].art).toBe(render("line", LINE.replace("5.8, 8.1", "5.8, 12")));
  });

  it("takes its table and the empty appendix with it when removed", () => {
    const md = withFigure();
    const out = removeChartData(md, chartsIn(md)[0]);
    expect(out).not.toContain("Appendix");
    expect(out).not.toContain("| x ");
    expect(out).toContain("## Findings\n\nText.\n\n[^a]: A source.");
  });
});

describe("charts in the old form", () => {
  const art = (k: "bar" | "line", s: string) => "```text\n" + render(k, s) + "\n```";
  it("are written as chart blocks, a line chart's data as a table", () => {
    const old = `# R\n\n${art("bar", BAR)}\n\nText.\n\n${art("line", LINE)}\n\n${makeComment("bar", render("bar", BAR), BAR)}\n\n${makeComment("line", render("line", LINE), LINE)}\n`;
    const md = upgradeCharts(old);
    expect(md).not.toContain("simplesaurus:diagram");
    expect(md).toBe(`# R\n\n${chartBlock("bar", BAR)}\n\nText.\n\n${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n`);
  });

  it("put a figure's data in the appendix", () => {
    const old = metaToEnd(`# R\n\n${art("line", LINE)}\n\n${diagramCaption("fig-speed", "Speed")}\n\n${makeComment("line", render("line", LINE), LINE)}\n`);
    const md = renumberFigures(upgradeCharts(old));
    expect(md).toContain("```line\n");
    expect(md).toContain("## Appendix: Data for figures\n\n*Data for [Figure 1](#fig-speed).*\n\n| x  | Measured | Ideal |");
    expect(chartsIn(md)[0].source).toBe(LINE);
  });

  it("put other diagrams' hidden sources in view, under their drawings", () => {
    const flow = "A -> B";
    const old = `# R\n\n${"```text\n" + render("flow", flow) + "\n```"}\n\n${makeComment("flow", render("flow", flow), flow)}\n`;
    expect(upgradeCharts(old)).toBe(`# R\n\n\`\`\`flow\n${render("flow", flow)}\n── source ──\n${flow}\n\`\`\`\n`);
  });
});

describe("diagrams in the old form whose drawing reads back", () => {
  const TREE = "root\n  kid\n    grandchild";
  const old = (art: string, renderer?: number) => {
    const c = makeComment("tree", art, TREE);
    return `# R\n\n\`\`\`text\n${art}\n\`\`\`\n\n${renderer ? c.replace(/ r\d+/, ` r${renderer}`) : c}\n`;
  };

  it("lose their hidden source", () => {
    expect(upgradeCharts(old(render("tree", TREE)))).toBe(`# R\n\n${chartBlock("tree", TREE)}\n`);
  });

  it("one drawn by an older renderer is drawn again first", () => {
    const stale = render("tree", TREE).replace("└── kid", "`-- kid");
    expect(upgradeCharts(old(stale, 3))).toBe(`# R\n\n${chartBlock("tree", TREE)}\n`);
  });

  it("one changed by hand keeps its drawing as it is, its source in view under it", () => {
    const edited = render("tree", TREE).replace("grandchild", "grandchild (edited)");
    expect(upgradeCharts(old(edited))).toBe(`# R\n\n\`\`\`tree\n${edited}\n── source ──\n${TREE}\n\`\`\`\n`);
    expect(chartsIn(upgradeCharts(old(edited)))[0]).toMatchObject({ kind: "tree", art: edited, source: TREE, sourced: true });
  });

  it("flowcharts too: their drawings can't be read back", () => {
    const flow = "A -> B";
    const md = `# R\n\n\`\`\`text\n${render("flow", flow)}\n\`\`\`\n\n${makeComment("flow", render("flow", flow), flow)}\n`;
    expect(upgradeCharts(md)).toBe(`# R\n\n${diagramFence("flow", flow)}\n`);
    expect(upgradeCharts(upgradeCharts(md))).toBe(upgradeCharts(md));
  });
});
