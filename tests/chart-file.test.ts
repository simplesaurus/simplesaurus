// Diagrams and charts as plain Markdown (src/diagrams/chart-file.ts): every
// kind is its drawing, a "── source ──" line and its source, in one code
// block. The source is what the diagram is: redrawCharts draws it again
// whenever the drawing isn't what the source draws, and writes the older
// forms (a drawing alone, a table of data, a hidden source) this way once.
import { describe, expect, it } from "vitest";
import { diagramFence, diagramMarkdown, addChartData, drawnChartSource, chartsIn, heatTable, lineTable, parseBarArt, redrawCharts, removeChartData, tableCells, tableSource, upgradeCharts } from "../src/diagrams/chart-file";
import { render, type DiagramKind } from "../src/diagrams/render";
import { makeComment } from "../src/diagrams/format";
import { diagramCaption, renumberFigures } from "../src/figures";
import { metaToEnd } from "../src/format/meta";

const BAR = "Postgres: 120 ms\nMySQL: 95 ms\nSQL Server: 1,400.5 ms\nOracle: 0.001";
const LINE = "x: 1, 2, 4, 8, 16\nMeasured: 1, 1.9, 3.4, 5.8, 8.1\nIdeal: 1, 2, 4, 8, 16";
const HEAT = "x: 9am, 12pm, 3pm\nMon: 3, 8, 12\nTue: 4, 9, 14";
const TREE = "root\n  kid\n    grandchild";

/** A diagram as files had it until 0.3.2: its drawing alone. */
const drawingOnly = (kind: DiagramKind, source: string) => "```" + kind + "\n" + render(kind, source) + "\n```";

describe("a progress chart", () => {
  const P = "Design: 100%\nBuild: 7/10 tasks\nDocs: 2 of 3";
  it("is read back from its drawing exactly", () => {
    expect(drawnChartSource("progress", render("progress", P))).toBe(P);
  });
  it("kept as its drawing alone in an older file, with a value retyped under its bar, is written with what was read under its drawing, a stale percent dropped", () => {
    const md = `# R\n\n${drawingOnly("progress", P)}\n`;
    const edited = md.replace("7/10 tasks · 70%", "9/10 tasks · 70%");
    expect(edited).not.toBe(md);
    expect(chartsIn(edited)[0]).toMatchObject({ sourced: false, source: P.replace("7/10", "9/10") });
    expect(redrawCharts(edited)).toBe(`# R\n\n${diagramFence("progress", P.replace("7/10", "9/10"))}\n`);
  });
  it("is drawn again when a value is changed in its source", () => {
    const md = `# R\n\n${diagramFence("progress", P)}\n`;
    expect(redrawCharts(md.replace("Build: 7/10 tasks", "Build: 9/10 tasks"))).toBe(`# R\n\n${diagramFence("progress", P.replace("7/10", "9/10"))}\n`);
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

  it("is kept as its drawing, a source line, then its source, and is left as it is while the two agree", () => {
    const block = "```bar\n" + render("bar", BAR) + "\n── source ──\n" + BAR + "\n```";
    expect([diagramFence("bar", BAR), diagramMarkdown("bar", BAR)]).toEqual([block, { art: render("bar", BAR), markdown: block }]);
    expect(chartsIn(`# R\n\n${block}\n`)).toMatchObject([{ kind: "bar", art: render("bar", BAR), source: BAR, sourced: true, table: null }]);
    expect(redrawCharts(`# R\n\n${block}\n`)).toBe(`# R\n\n${block}\n`);
  });

  it("kept as its drawing alone in an older file is written once with its source under it", () => {
    const md = `# R\n\n${drawingOnly("bar", BAR)}\n`;
    expect(chartsIn(md)[0]).toMatchObject({ sourced: false, source: BAR });
    const now = `# R\n\n${diagramFence("bar", BAR)}\n`;
    expect([redrawCharts(md), redrawCharts(now)]).toEqual([now, now]);
  });

  it("kept as its drawing alone, with a value retyped in the drawing, is written with the value as retyped", () => {
    const edited = `# R\n\n${drawingOnly("bar", BAR)}\n`.replace("120 ms", "240 ms");
    expect(chartsIn(edited)[0].source).toContain("Postgres: 240 ms");
    expect(redrawCharts(edited)).toBe(`# R\n\n${diagramFence("bar", BAR.replace("120", "240"))}\n`);
  });

  it("is drawn again when its source is changed, the drawing it had not read", () => {
    const edited = `# R\n\n${diagramFence("bar", BAR)}\n`.replace("Postgres: 120 ms", "Postgres: 240 ms");
    // (The drawing still says 120 ms.)
    expect(chartsIn(edited)[0]).toMatchObject({ source: BAR.replace("120", "240"), art: render("bar", BAR) });
    expect(redrawCharts(edited)).toBe(`# R\n\n${diagramFence("bar", BAR.replace("120", "240"))}\n`);
  });

  it("with its drawing changed by hand is drawn over from its source", () => {
    const md = `# R\n\n${diagramFence("bar", BAR)}\n`;
    const edited = md.replace("120 ms\n", "999 ms\n");
    expect(edited).not.toBe(md);
    expect(chartsIn(edited)[0].source).toBe(BAR);
    expect(redrawCharts(edited)).toBe(md);
  });

  it("with only a source line and its source is drawn", () => {
    const md = "# R\n\n```bar\n── source ──\n" + BAR + "\n```\n\nAfter.\n";
    expect(chartsIn(md)[0]).toMatchObject({ kind: "bar", art: "", source: BAR, sourced: true });
    expect(redrawCharts(md)).toBe(`# R\n\n${diagramFence("bar", BAR)}\n\nAfter.\n`);
  });

  it("whose source is empty, or draws nothing, keeps the drawing it has", () => {
    const nothing = "# only a comment";
    expect(render("bar", nothing)).toBe("");
    for (const source of ["", nothing]) {
      const md = "# R\n\n```bar\n" + render("bar", BAR) + "\n── source ──\n" + source + "\n```\n";
      expect(redrawCharts(md), JSON.stringify(source)).toBe(md);
    }
  });

  it("isn't one when a line isn't a bar", () => {
    expect(parseBarArt("just some text")).toBeNull();
  });
});

describe("a line chart's table, as older files have it", () => {
  it("holds the values as written, and gives the source back", () => {
    const t = lineTable(LINE);
    expect(t).toBe("| x  | Measured | Ideal |\n| :- | :------- | :---- |\n| 1  | 1        | 1     |\n| 2  | 1.9      | 2     |\n| 4  | 3.4      | 4     |\n| 8  | 5.8      | 8     |\n| 16 | 8.1      | 16    |");
    expect(tableSource(tableCells(t))).toBe(LINE);
  });

  it("keeps a gap as an empty cell", () => {
    const src = "x: a, b, c\nS: 1, , 3";
    expect(tableSource(tableCells(lineTable(src)))).toBe(src);
  });

  it("under a chart without a caption is read as its source, then written under the drawing and removed", () => {
    const md = `# R\n\n${drawingOnly("line", LINE)}\n\n${lineTable(LINE)}\n\nAfter.\n`;
    const [c] = chartsIn(md);
    expect(c).toMatchObject({ kind: "line", source: LINE, figure: null, sourced: false });
    expect(c.table!.caption).toBeNull();
    const now = `# R\n\n${diagramFence("line", LINE)}\n\nAfter.\n`;
    expect([redrawCharts(md), redrawCharts(now)]).toEqual([now, now]);
  });

  it("with a number changed in it is what the chart is drawn from", () => {
    const md = `# R\n\n${drawingOnly("line", LINE)}\n\n${lineTable(LINE)}\n\nAfter.\n`.replace("| 16 | 8.1      | 16    |", "| 16 | 12       | 16    |");
    expect(redrawCharts(md)).toBe(`# R\n\n${diagramFence("line", LINE.replace("5.8, 8.1", "5.8, 12"))}\n\nAfter.\n`);
  });

  it("missing from under the chart leaves the drawing as it is: there is nothing to draw it from", () => {
    const md = `# R\n\n${drawingOnly("line", LINE)}\n\nAfter.\n`;
    expect(chartsIn(md)[0]).toMatchObject({ source: "", table: null });
    expect(redrawCharts(md)).toBe(md);
  });
});

describe("a table after a chart that has its source under its drawing", () => {
  const OTHER = lineTable("x: 1, 2\nOther: 5, 6");
  it("is a table of its own: it isn't read as the chart's data, and it stays when the chart is drawn again", () => {
    const md = `# R\n\n${diagramFence("line", LINE)}\n\n${OTHER}\n`;
    expect(chartsIn(md)[0].source).toBe(LINE);
    expect(redrawCharts(md)).toBe(md);
    const next = LINE.replace("5.8, 8.1", "5.8, 12");
    expect(redrawCharts(md.replace(LINE, next))).toBe(`# R\n\n${diagramFence("line", next)}\n\n${OTHER}\n`);
  });
});

describe("a line chart that is a figure, in an older file", () => {
  const withFigure = () => {
    const body = `# R\n\nAs [Figure 1](#fig-build-time) shows.\n\n${drawingOnly("line", LINE)}\n\n${diagramCaption("fig-build-time", "Build time by cache size")}\n\n## Findings\n\nText.\n\n[^a]: A source.\n`;
    return renumberFigures(metaToEnd(addChartData(metaToEnd(body), "fig-build-time", lineTable(LINE))));
  };

  it("has its data in the appendix, captioned with a link to it", () => {
    const md = withFigure();
    expect(md).toContain("## Findings\n\nText.\n\n## Appendix: Data for figures\n\n*Data for [Figure 1](#fig-build-time).*\n\n| x  | Measured | Ideal |");
    expect(md.indexOf("## Appendix")).toBeLessThan(md.indexOf("[^a]: A source."));
    const [c] = chartsIn(md);
    expect(c).toMatchObject({ figure: "fig-build-time", source: LINE, sourced: false });
    expect(c.table!.caption).not.toBeNull();
  });

  it("is written with its source under its drawing, and its table, the table's caption and the emptied appendix are removed", () => {
    const md = withFigure();
    const now = redrawCharts(md);
    expect(now).toBe(md.replace(drawingOnly("line", LINE), diagramFence("line", LINE)).replace(/## Appendix: Data for figures\n\n\*Data for[^\n]*\n\n(?:\|[^\n]*\n)+\n/, ""));
    expect(now).toContain("## Findings\n\nText.\n\n[^a]: A source.");
    expect(now).not.toMatch(/Appendix|Data for|^\|/m);
    expect(chartsIn(now)).toMatchObject([{ figure: "fig-build-time", source: LINE, sourced: true, table: null }]);
    expect(redrawCharts(now)).toBe(now);
  });

  it("is drawn from its table as it now is when a number in it was changed", () => {
    const md = withFigure().replace("| 16 | 8.1      | 16    |", "| 16 | 12       | 16    |");
    const now = redrawCharts(md);
    expect(chartsIn(now)).toMatchObject([{ art: render("line", LINE.replace("5.8, 8.1", "5.8, 12")), source: LINE.replace("5.8, 8.1", "5.8, 12"), sourced: true }]);
    expect(now).not.toMatch(/Appendix|Data for|^\|/m);
  });

  it("with another figure's data in the appendix too, each is written from its own table and the appendix goes with the last", () => {
    const other = `${drawingOnly("heatmap", HEAT)}\n\n${diagramCaption("fig-busy", "Busy hours")}`;
    const both = renumberFigures(metaToEnd(addChartData(metaToEnd(withFigure().replace("## Findings", `${other}\n\n## Findings`)), "fig-busy", heatTable(HEAT))));
    expect(chartsIn(both).map((c) => [c.kind, c.source, !!c.table?.caption])).toEqual([["line", LINE, true], ["heatmap", HEAT, true]]);
    const now = redrawCharts(both);
    expect(chartsIn(now).map((c) => [c.kind, c.source, c.sourced, c.table])).toEqual([["line", LINE, true, null], ["heatmap", HEAT, true, null]]);
    expect(now).not.toMatch(/Appendix|Data for|^\|/m);
    expect(redrawCharts(now)).toBe(now);
  });

  it("takes its table and the empty appendix with it when removed", () => {
    const md = withFigure();
    const out = removeChartData(md, chartsIn(md)[0]);
    expect(out).not.toContain("Appendix");
    expect(out).not.toContain("| x ");
    expect(out).toContain("## Findings\n\nText.\n\n[^a]: A source.");
  });
});

describe("diagrams in the oldest form (a text block, the source hidden in a comment)", () => {
  const art = (k: DiagramKind, s: string) => "```text\n" + render(k, s) + "\n```";
  it("are written with their sources under their drawings, a line chart too: no table is made", () => {
    const old = `# R\n\n${art("bar", BAR)}\n\nText.\n\n${art("line", LINE)}\n\n${makeComment("bar", render("bar", BAR), BAR)}\n\n${makeComment("line", render("line", LINE), LINE)}\n`;
    const md = upgradeCharts(old);
    expect(md).not.toContain("simplesaurus:diagram");
    expect(md).toBe(`# R\n\n${diagramFence("bar", BAR)}\n\nText.\n\n${diagramFence("line", LINE)}\n`);
    expect([upgradeCharts(md), redrawCharts(md)]).toEqual([md, md]);
  });

  it("a figure's line chart has its source under its drawing as well: no appendix is made", () => {
    const old = metaToEnd(`# R\n\n${art("line", LINE)}\n\n${diagramCaption("fig-speed", "Speed")}\n\n${makeComment("line", render("line", LINE), LINE)}\n`);
    const md = renumberFigures(upgradeCharts(old));
    expect(md).toContain(`${diagramFence("line", LINE)}\n\n*Figure 1.* Speed.`);
    expect(md).not.toMatch(/Appendix|Data for|^\|/m);
    expect(chartsIn(md)).toMatchObject([{ figure: "fig-speed", source: LINE, sourced: true, table: null }]);
  });

  it("flowcharts too, and doing it again changes nothing", () => {
    const flow = "A -> B";
    const old = `# R\n\n${art("flow", flow)}\n\n${makeComment("flow", render("flow", flow), flow)}\n`;
    expect(upgradeCharts(old)).toBe(`# R\n\n\`\`\`flow\n${render("flow", flow)}\n── source ──\n${flow}\n\`\`\`\n`);
    expect(upgradeCharts(old)).toBe(`# R\n\n${diagramFence("flow", flow)}\n`);
    expect(upgradeCharts(upgradeCharts(old))).toBe(upgradeCharts(old));
  });
});

describe("a tree in the oldest form", () => {
  const old = (art: string, renderer?: number) => {
    const c = makeComment("tree", art, TREE);
    return `# R\n\n\`\`\`text\n${art}\n\`\`\`\n\n${renderer ? c.replace(/ r\d+/, ` r${renderer}`) : c}\n`;
  };
  const today = `# R\n\n${diagramFence("tree", TREE)}\n`;

  it("has its hidden source put in view under its drawing", () => {
    expect(upgradeCharts(old(render("tree", TREE)))).toBe(today);
  });

  it("drawn by an older renderer keeps that drawing when its source is put under it, and is then drawn again as today's", () => {
    const stale = render("tree", TREE).replace("└── kid", "`-- kid");
    expect(stale).not.toBe(render("tree", TREE));
    const up = upgradeCharts(old(stale, 3));
    expect(up).toBe(`# R\n\n\`\`\`tree\n${stale}\n── source ──\n${TREE}\n\`\`\`\n`);
    expect(redrawCharts(up)).toBe(today);
  });

  it("changed by hand keeps its drawing when its source is put under it, and is then drawn over from the source", () => {
    const edited = render("tree", TREE).replace("grandchild", "grandchild (edited)");
    const up = upgradeCharts(old(edited));
    expect(up).toBe(`# R\n\n\`\`\`tree\n${edited}\n── source ──\n${TREE}\n\`\`\`\n`);
    expect(chartsIn(up)[0]).toMatchObject({ kind: "tree", art: edited, source: TREE, sourced: true });
    expect(redrawCharts(up)).toBe(today);
  });
});

describe("a tree, layers or timeline diagram kept as its drawing alone, in an older file", () => {
  const LAYERS = "App\nLibrary\nKernel";
  const TIMELINE = "Q1: Start\nQ2: End";
  it("is written once with the source read from its drawing under it", () => {
    const md = `# R\n\n${drawingOnly("tree", TREE)}\n\nText.\n\n${drawingOnly("layers", LAYERS)}\n\n${drawingOnly("timeline", TIMELINE)}\n`;
    const now = `# R\n\n${diagramFence("tree", TREE)}\n\nText.\n\n${diagramFence("layers", LAYERS)}\n\n${diagramFence("timeline", TIMELINE)}\n`;
    expect(chartsIn(md).map((c) => [c.kind, c.source, c.sourced])).toEqual([["tree", TREE, false], ["layers", LAYERS, false], ["timeline", TIMELINE, false]]);
    expect([redrawCharts(md), redrawCharts(now)]).toEqual([now, now]);
  });
});

describe("a code block in a diagram's language that isn't a diagram (no source line, and not a drawing)", () => {
  const DIFF = ["diff --git a/src/a.ts b/src/a.ts", "index e43f67d..4f865da 100644", "--- a/src/a.ts", "+++ b/src/a.ts", "@@ -1,3 +1,3 @@", " const a = 1;", "-const b = 2;", "+const b = 3;", " export { a, b };"].join("\n");
  const others: [language: string, what: string, text: string][] = [
    ["diff", "a git diff", DIFF],
    ["tree", "a folder listing indented with spaces", "src/\n  main.ts\n  lib/\n    a.ts"],
    ["tree", "a tree drawing broken by hand", "root\n├── changed by hand\n  └── and no longer a tree"],
    ["flow", "arrows written out", "A -> B\nB -> C"],
    ["state", "arrows written out", "idle -> running: start"],
    ["bar", "words", "just some text\nPostgres: 120 ms"],
    ["timeline", "words", "notes, not a timeline's drawing"],
    ["gitgraph", "git log's graph", "* 4f865da (HEAD -> main) Fix\n* e43f67d Start"],
  ];
  for (const [language, what, text] of others) {
    it(`a ${language} block holding ${what} is left exactly as it is`, () => {
      const md = `# R\n\nBefore.\n\n\`\`\`${language}\n${text}\n\`\`\`\n\nAfter.\n`;
      expect([redrawCharts(md), upgradeCharts(md)]).toEqual([md, md]);
    });
  }

  it("a git diff stays as it is beside diagrams that are drawn", () => {
    const block = "```diff\n" + DIFF + "\n```";
    const md = `# R\n\n${block}\n\n\`\`\`bar\n── source ──\n${BAR}\n\`\`\`\n\n${block}\n\n${drawingOnly("tree", TREE)}\n\n${block}\n`;
    expect(redrawCharts(md)).toBe(`# R\n\n${block}\n\n${diagramFence("bar", BAR)}\n\n${block}\n\n${diagramFence("tree", TREE)}\n\n${block}\n`);
  });
});

describe("a document mixing every form", () => {
  const FLOW = "A -> B\nB -> C";
  const STATE = "idle -> busy: go";
  const TIMELINE = "Q1: Start\nQ2: End";
  const P = "Design: 100%\nBuild: 7/10 tasks";
  const DIFF = "```diff\n--- a/x\n+++ b/x\n@@ -1 +1 @@\n-old\n+new\n```";
  const parts = [
    "# R",
    // As it is kept today.
    diagramFence("flow", FLOW),
    // Its source changed.
    diagramFence("bar", BAR).replace("Postgres: 120 ms", "Postgres: 240 ms"),
    // Its drawing changed by hand.
    diagramFence("tree", TREE).replace("└── grandchild", "└── grandchild!"),
    // Not drawn yet.
    "```progress\n── source ──\n" + P + "\n```",
    // Older: drawings alone.
    drawingOnly("bar", BAR),
    drawingOnly("timeline", TIMELINE),
    // Older: a table under the drawing.
    drawingOnly("line", LINE),
    lineTable(LINE),
    "Text between.",
    // Older: a figure, its table in the appendix.
    drawingOnly("heatmap", HEAT),
    diagramCaption("fig-busy", "Busy hours"),
    // Not diagrams.
    DIFF,
    "```flow\nA -> B\n```",
    // Oldest: a text block and a hidden source.
    "```text\n" + render("state", STATE) + "\n```",
    "[^a]: A source.",
    makeComment("state", render("state", STATE), STATE),
  ];
  const mixed = renumberFigures(metaToEnd(addChartData(metaToEnd(parts.join("\n\n") + "\n"), "fig-busy", heatTable(HEAT))));

  it("is written with every diagram as its drawing over its source, and what isn't a diagram as it was", () => {
    const now = redrawCharts(upgradeCharts(mixed));
    const wanted: [DiagramKind, string][] = [["flow", FLOW], ["bar", BAR.replace("120", "240")], ["tree", TREE], ["progress", P], ["bar", BAR], ["timeline", TIMELINE], ["line", LINE], ["heatmap", HEAT], ["state", STATE]];
    expect(chartsIn(now).map((c) => [c.kind, c.source, c.sourced, c.table, c.art === render(c.kind, c.source)])).toEqual(wanted.map((d) => [...d, true, null, true]));
    expect(now).toContain(`${DIFF}\n\n\`\`\`flow\nA -> B\n\`\`\`\n`);
    expect(now).toContain("Text between.");
    expect(now).not.toMatch(/Appendix|Data for|^\||simplesaurus:diagram/m);
  });

  it("drawn a second time changes nothing, whether or not the oldest form was written first", () => {
    for (const md of [mixed, upgradeCharts(mixed)]) {
      const once = redrawCharts(md);
      expect(once).not.toBe(md);
      expect(redrawCharts(once)).toBe(once);
    }
    const now = redrawCharts(upgradeCharts(mixed));
    expect(upgradeCharts(now)).toBe(now);
  });
});

describe("an older line chart whose table of data is before it in the file", () => {
  it("is written with its source under its drawing where it is, the table and its appendix gone and the text between left as it was", () => {
    const source = "x: 1, 2, 3\nLoad: 4, 9, 2";
    const table = "| x  | Load |\n| :- | :--- |\n| 1  | 4    |\n| 2  | 9    |\n| 3  | 2    |";
    const fig = "*Figure 1.* Load.\n\n<!-- simplesaurus:figure fig-load diagram -->";
    const older = `# T\n\n## Appendix: Data for figures\n\n*Data for [Figure 1](#fig-load).*\n\n${table}\n\n## Later\n\nWords between.\n\n\`\`\`line\n${render("line", source)}\n\`\`\`\n\n${fig}\n\nAfter.\n`;
    const today = `# T\n\n## Later\n\nWords between.\n\n${diagramFence("line", source)}\n\n${fig}\n\nAfter.\n`;
    expect(redrawCharts(older)).toBe(today);
    expect(redrawCharts(today)).toBe(today);
  });
});
