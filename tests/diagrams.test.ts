// @vitest-environment jsdom
import { metaToEnd, stripMeta } from "../src/format/meta";
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { busRows, diagramWarnings, render, tree, timeline, flowchart, sequence, layers, stateDiagram } from "../src/diagrams/render";
import { strWidth } from "../src/diagrams/canvas";
import { diagrams, findLinks, insertDiagram, updateDiagram } from "../src/diagrams/plugin";

/** Lines that cross: a ┼ with no arrowhead under it (one with ▼ under it is
 *  where lines meet and go on as one). */
const crossings = (art: string) => {
  const rows = art.split("\n").map((r) => [...r]);
  return rows.reduce((n, r, i) => n + r.filter((c, j) => c === "┼" && rows[i + 1]?.[j] !== "▼").length, 0);
};

describe("renderers", () => {
  it("tree", () => {
    expect(tree("root\n  a\n    a1\n    a2\n  b")).toBe(["root", "├── a", "│   ├── a1", "│   └── a2", "└── b"].join("\n"));
  });

  it("timeline", () => {
    expect(timeline("Q1: Start\nQ2: End")).toBe(["Q1  ●  Start", "    │", "Q2  ◆  End"].join("\n"));
  });

  it("flowchart chain is a straight vertical line", () => {
    expect(flowchart("A -> B")).toBe(["┌───┐", "│ A │", "└─┬─┘", "  │", "  ▼", "┌───┐", "│ B │", "└───┘"].join("\n"));
  });

  it("flowchart arrows from several boxes into one join on one line", () => {
    const art = flowchart("Split -> A\nSplit -> B\nSplit -> C\nA -> Merge\nB -> Merge\nC -> Merge");
    expect(art).toContain("└─────┼─────┘");
  });

  it("flowchart lines into different boxes never run along one another", () => {
    // Spans 0–10 and 4–14 overlap: they need a row each.
    const rows = busRows([{ x: 0, to: [{ id: 1, x: 10 }] }, { x: 4, to: [{ id: 2, x: 14 }] }]);
    expect(rows[0]).not.toBe(rows[1]);
    // Both into the same box: one row is enough.
    expect(busRows([{ x: 0, to: [{ id: 1, x: 10 }] }, { x: 20, to: [{ id: 1, x: 10 }] }])).toEqual([0, 0]);
  });

  it("flowchart lines avoid crossing when another row order allows it", () => {
    // Two lines both heading right: the left one on top would cross the
    // other's drop and be crossed by it; the right one on top crosses nothing.
    const rows = busRows([{ x: 0, to: [{ id: 1, x: 10 }] }, { x: 5, to: [{ id: 2, x: 15 }] }]);
    expect(rows[1]).toBeLessThan(rows[0]);
  });

  it("flowchart draws an arrow back up, as one two-way line with its reverse", () => {
    const art = flowchart("A -> B\nA -> C\nC -> A: again");
    expect(art).toContain("▲ again");
    expect(art).not.toContain("↺");
    // The box widens to hold its two lines a column apart.
    expect(art).not.toMatch(/│▲|▲│/);
  });

  it("sequence draws lifelines, arrows and dashed replies", () => {
    const art = sequence("A -> B: hi\nB ..> A: yo");
    expect(art).toContain("▶");
    expect(art).toContain("◀╌");
    expect(art.split("\n")[0]).toMatch(/^┌───┐ +┌───┐$/);
  });

  it("layers: every line is the same width", () => {
    const rows = layers("Top\nA | B | C\nBottom").split("\n").filter((l) => l.startsWith("┌"));
    expect(new Set(rows.map(strWidth)).size).toBe(1);
  });

  it("wide characters keep boxes aligned", () => {
    const [top, mid, bottom] = flowchart("日本 -> x").split("\n");
    expect(strWidth(top)).toBe(strWidth(mid));
    expect(strWidth(mid)).toBe(strWidth(bottom));
  });

  it("empty source draws nothing instead of throwing", () => {
    for (const k of ["flow", "sequence", "tree", "layers", "timeline"] as const) expect(render(k, "  \n")).toBe("");
  });
});

describe("file layout", () => {
  it("moves diagram sources to the end of the file", () => {
    const md = "# T\n\n<!-- simplesaurus:diagram tree 0a\nx\n-->\n\n```text\nx\n```\n\nEnd.\n";
    expect(metaToEnd(md)).toBe("# T\n\n```text\nx\n```\n\nEnd.\n\n<!-- simplesaurus:diagram tree 0a\nx\n-->\n");
    expect(stripMeta(md)).toBe("# T\n\n```text\nx\n```\n\nEnd.\n");
  });
});

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(gfm)
    .use(diagrams(() => {}))
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, md: () => metaToEnd(e.action(getMarkdown())) };
}

describe("diagrams in the editor", () => {
  it("insert -> save -> reload keeps the art in place with its source under it, nothing hidden", async () => {
    const a = await editor("# Doc\n\nBefore.\n\nAfter.");
    const { view } = a;
    // cursor at end of "Before."
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.child(0).nodeSize + 8)));
    insertDiagram(view, "flow", "A -> B");
    const saved = a.md();
    const art = flowchart("A -> B");
    expect(saved.indexOf("Before.")).toBeLessThan(saved.indexOf(art));
    expect(saved.indexOf(art)).toBeLessThan(saved.indexOf("After."));
    expect(saved).not.toContain("<!--");
    expect(saved).toContain("```flow\n" + art + "\n── source ──\nA -> B\n```");

    const b = await editor(saved);
    const links = findLinks(b.view.state.doc);
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ kind: "flow", source: "A -> B", handEdited: false, sourced: true });
    expect(b.md()).toBe(saved); // stable
    expect(b.view.dom.querySelector(".diagram-bar")).not.toBeNull();
  });

  it("hand edits keep the link and are flagged", async () => {
    const a = await editor("");
    insertDiagram(a.view, "flow", "A -> B");
    const link = findLinks(a.view.state.doc)[0]!;
    a.view.dispatch(a.view.state.tr.insertText("!", link.block + 2));
    const after = findLinks(a.view.state.doc);
    expect(after).toHaveLength(1);
    expect(after[0]!.handEdited).toBe(true);
    // ...and the link survives a save/reload
    expect(findLinks((await editor(a.md())).view.state.doc)).toHaveLength(1);
  });

  it("update redraws from the source", async () => {
    const a = await editor("");
    insertDiagram(a.view, "flow", "A -> B");
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "state", "A -> B: go");
    expect(a.md()).toBe("```state\n" + render("state", "A -> B: go") + "\n── source ──\nA -> B: go\n```\n");
  });

  it("a diagram whose drawing reads back is kept like any other, its source under its drawing, and the drawing isn't read", async () => {
    const a = await editor("");
    insertDiagram(a.view, "tree", "root\n  kid");
    expect(a.md()).toBe("```tree\nroot\n└── kid\n── source ──\nroot\n  kid\n```\n");
    // Renamed in the drawing: the source still says what the tree is, and the drawing differs from it.
    const link = findLinks(a.view.state.doc)[0]!;
    a.view.dispatch(a.view.state.tr.insertText("!", link.block + 2));
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ kind: "tree", source: "root\n  kid", sourced: true, handEdited: true });
    // Edit draws over the change, from the source.
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "tree", "root\n  kid");
    expect(a.md()).toBe("```tree\nroot\n└── kid\n── source ──\nroot\n  kid\n```\n");
    // Changed to another kind, it is kept the same way.
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "flow", "A -> B");
    expect(a.md()).toBe("```flow\n" + flowchart("A -> B") + "\n── source ──\nA -> B\n```\n");
    expect(a.md()).not.toContain("<!--");
  });

  it("a tree kept as its drawing alone, from an older file, is still a tree read from its drawing, and Edit writes its source under it", async () => {
    const a = await editor("```tree\nroot\n└── kid\n```\n");
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ kind: "tree", source: "root\n  kid", handEdited: false });
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "tree", "root\n  kid\n  other");
    expect(a.md()).toBe("```tree\n" + render("tree", "root\n  kid\n  other") + "\n── source ──\nroot\n  kid\n  other\n```\n");
  });

  it("deleting the art deletes its source", async () => {
    const a = await editor("Text.");
    insertDiagram(a.view, "tree", "root\n  kid");
    const link = findLinks(a.view.state.doc)[0]!;
    const block = a.view.state.doc.nodeAt(link.block)!;
    a.view.dispatch(a.view.state.tr.delete(link.block, link.block + block.nodeSize));
    expect(a.md()).not.toContain("simplesaurus:diagram");
    expect(a.md().trim()).toBe("Text.");
  });
});

describe("flowchart labels", () => {
  it("two labelled arrows into the same box both keep their labels", () => {
    const src = "Start -> Many writers?\nMany writers? -> PostgreSQL: yes\nMany writers? -> Huge data?: no\nHuge data? -> PostgreSQL: yes\nHuge data? -> SQLite: no";
    const art = flowchart(src);
    expect(diagramWarnings("flow", src)).toEqual([]);
    expect(art.match(/\byes\b/g)?.length).toBe(2);
    expect(art.match(/\bno\b/g)?.length).toBe(2);
  });
});

describe("hidden blocks are whole lines", () => {
  it("an example of a tag in inline code is left alone", () => {
    const md = "| `<!-- simplesaurus:diagram … -->` | A diagram's source |\n\n<!-- simplesaurus:layout a4 -->\n\nAfter.\n";
    expect(metaToEnd(md)).toBe("| `<!-- simplesaurus:diagram … -->` | A diagram's source |\n\nAfter.\n\n<!-- simplesaurus:layout a4 -->\n");
    expect(stripMeta(md)).toContain("`<!-- simplesaurus:diagram … -->`");
  });
});

describe("flowchart labels", () => {
  it("combines arrows between the same boxes into one, with all their labels", () => {
    const src = "Char class? -> Keep: punctuation\nChar class? -> Keep: space\nChar class? -> Keep: unassigned\nChar class? -> Replace: letter";
    const art = flowchart(src);
    expect(art.match(/│ Keep │/g)).toHaveLength(1);
    // Joined, and wrapped to keep the drawing narrow.
    expect(art).toMatch(/punctuation,\s+│\n\s+│ space,\s+│\n\s+│ unassigned/);
    // labels never run into each other or a line
    expect(art).not.toMatch(/unassigned\S|\Sletter/);
    expect(diagramWarnings("flow", src)).toEqual([]);
  });
  it("names the arrow whose label couldn't be shown", () => {
    // Each of A, B and C has another arrow too, so each enters Done by a
    // column of its own (none joins another's line), and their labels go by
    // Done, which has room for two: either side of the outer ones.
    const src = "Start -> A\nStart -> B\nStart -> C\nA -> Done: one\nA -> X\nB -> Done: two\nB -> Y\nC -> Done: three\nC -> Z";
    expect(diagramWarnings("flow", src)).toEqual([expect.stringContaining("“two” (B → Done)")]);
  });
});

describe("charts", () => {
  it("draws bars to scale, keeping units", () => {
    const art = render("bar", "Postgres: 120 ms\nOracle: 60 ms\nNone: 0");
    const [pg, ora, none] = art.split("\n");
    expect(pg).toMatch(/^Postgres │█{40} 120 ms$/);
    expect(ora).toMatch(/^Oracle   │█{20} {21}60 ms$/);
    expect(none).toBe("None     │                                         0");
    expect(diagramWarnings("bar", "Postgres\nX: -3")).toEqual([expect.stringContaining("no value"), expect.stringContaining("negative")]);
  });
  it("draws progress bars out of their own totals, the value under each bar", () => {
    expect(render("progress", "Design: 100%\nBuild: 7/10 tasks\nNot yet: 0%")).toBe(
      [
        "Design  │████████████████████│",
        "                 100%",
        "Build   │██████████████░░░░░░│",
        "           7/10 tasks · 70%",
        "Not yet │░░░░░░░░░░░░░░░░░░░░│",
        "                  0%",
      ].join("\n"),
    );
    // Started shows a cell, and only finished is full.
    const bar = (v: string) => render("progress", `A: ${v}`).split("\n")[0];
    expect(bar("1%")).toContain("│█░");
    expect(bar("99%")).toContain("█░│");
    expect(bar("3 of 4")).toBe(bar("75%"));
    expect(diagramWarnings("progress", "A: 60\nB: 3/0\nC: 120%\nD")).toEqual([
      expect.stringContaining("no % or total"),
      expect.stringContaining("out of zero"),
      expect.stringContaining("over 100%"),
      expect.stringContaining("no value"),
    ]);
  });
  it("draws an event timeline across, each event centred on its marker", () => {
    expect(render("events", "2026-09: Spike started\n2026-11: GA")).toBe(["2026-09   2026-11", "   ●─────────◆", " Spike       GA", "started"].join("\n"));
    // Now: solid up to it, dotted after, events not reached yet hollow.
    expect(render("events", "A: one\nB: two\nC: three\nnow: 1.5").split("\n")[1]).toBe("  ●────┈┈┈○┈┈┈┈┈┈┈◇");
    expect(render("events", "A: one\nB: two\nnow: 2").split("\n")[1]).toBe(render("events", "A: one\nB: two").split("\n")[1]);
    expect(diagramWarnings("events", "A: one\nB: two\nnow: 7\nnow: soon")).toEqual([expect.stringContaining("drawn as an event"), expect.stringContaining("off the timeline")]);
    expect(diagramWarnings("events", Array.from({ length: 9 }, (_, i) => `Week ${i}: Something happened`).join("\n"))).toEqual([expect.stringContaining("wider than most windows")]);
  });
  it("draws line charts with axes, markers and a legend", () => {
    const art = render("line", "x: 1, 2, 3\nUp: 0, 5, 10\nFlat: 2, 2, 2");
    expect(art).toContain("└┬");
    expect(art).toContain("●── Up   ○━━ Flat");
    expect(art.split("\n")[0]).toMatch(/^10 ┤ +╭─*●$/);
    expect(diagramWarnings("line", "x: 1, 2\nA: 1")).toEqual([expect.stringContaining("1 values for 2 x values")]);
  });
  it("draws each series as one unbroken line, in a style of its own", () => {
    const rows = render("line", "x: 1, 2, 3\nA: 0, 10, 0\nB: 5, 5, 5").split("\n").slice(0, 11);
    // A climbs and falls in light pieces; B runs flat in heavy ones.
    expect(rows.join("\n")).toMatch(/╭/);
    expect(rows.join("\n")).toMatch(/╯|╰/);
    expect(rows.some((r) => /━{5,}/.test(r))).toBe(true);
    // Every column between the first and last point has a line in it.
    for (let c = 4; c < rows[0].length - 1; c++) expect(rows.some((r) => r[c] && r[c] !== " ")).toBe(true);
  });
  it("starts a line chart's axis near values far from zero, with the middle tick on its points' row", () => {
    const rows = render("line", "x: 1, 2, 3, 4\nLatency: 28, 41, 60, 35").split("\n");
    expect(rows[0]).toMatch(/^70 ┤/);
    expect(rows[11]).toMatch(/^20 ┤/);
    const mid = render("line", "x: 1, 2, 3\nA: 0, 1, 2").split("\n");
    expect(mid.find((r) => r.startsWith("1 ┤"))).toContain("●");
  });
});

describe("state machines", () => {
  it("draw [*] as a start and an end, and are otherwise drawn as a flowchart", () => {
    const art = stateDiagram("[*] -> A\nA -> B\nB -> [*]");
    expect(art.split("\n")).toEqual(["  ●", "  │", "  ▼", "┌───┐", "│ A │", "└─┬─┘", "  │", "  ▼", "┌───┐", "│ B │", "└─┬─┘", "  │", "  ▼", "  ◉"]);
    expect(stateDiagram("A -> B")).toBe(flowchart("A -> B"));
  });

  it("draw a loop on the state's side, with its event", () => {
    expect(stateDiagram("A -> A: tick").split("\n")).toEqual(["┌───┐", "│ A ├─┐ tick", "│   ├◀┘", "└───┘"]);
  });

  it("give an unlabelled two-way line a shaft between its heads", () => {
    expect(flowchart("A -> B\nB -> A").split("\n").slice(3, 6)).toEqual(["  ▲", "  │", "  ▼"]);
  });

  it("draw an arrow and its reverse as one line, with a head at each end", () => {
    expect(stateDiagram("A -> B: go\nB -> A: back").split("\n")).toEqual(["┌───┐", "│ A │", "└───┘", "  ▲", "  │ ▼ go", "  │ ▲ back", "  ▼", "┌───┐", "│ B │", "└───┘"]);
    expect(stateDiagram("A -> B\nB -> A: retry").split("\n")).toEqual(["┌───┐", "│ A │", "└───┘", "  ▲", "  │ ▲ retry", "  ▼", "┌───┐", "│ B │", "└───┘"]);
  });

  it("draw an arrow back up several rows round the right in a lane, into the state's side", () => {
    const art = stateDiagram("[*] -> Queued\nQueued -> Running\nRunning -> Failed: error\nRunning -> Cancelled: cancel\nFailed -> Queued: retry");
    expect(art).toMatch(/│ Queued ├◀─+┐/);
    expect(art).toContain(" retry ");
    expect(art).not.toMatch(/▲|↺/);
  });

  it("keep a machine with many returns narrow, in lanes", () => {
    const art = stateDiagram("[*] -> S1\nS1 -> S2\nS2 -> S3\nS3 -> S4\nS4 -> S5\nS5 -> S1: r1\nS4 -> S1: r2\nS3 -> S1: r3\nS5 -> S2: r4\nS5 -> S3: r5");
    expect(Math.max(...art.split("\n").map((l) => [...l].length))).toBeLessThanOrEqual(22);
    expect((art.match(/┼/g) ?? []).length).toBeLessThanOrEqual(4);
  });

  it("lay out a machine whose states all return to one without crossings", () => {
    const art = stateDiagram("[*] -> running\nrunning -> draining: stop intake\nrunning -> vpn-down: GitLab gone\nrunning -> stopped: usage limit, or stop\nrunning -> silent: no beat\ndraining -> running: start intake\nvpn-down -> running: VPN back\nstopped -> running: driver restarted\nsilent -> running: beat again\nvpn-down -> stale: 30 min down\nsilent -> stale: 30 min silent\nstopped -> stale\nstale -> [*]: others take its tickets");
    expect(crossings(art)).toBe(0);
    for (const label of ["▼ stop intake", "▲ start intake", "▼ no beat", "▲ beat again", "▼ usage limit,", "  or stop", "▲ driver", "  restarted", "others take", "its tickets"]) expect(art).toContain(label);
    // Width first: it was 145 columns before arrows back up were flipped,
    // 119 before labels wrapped and kept to their side.
    expect(Math.max(...art.split("\n").map((l) => [...l].length))).toBeLessThanOrEqual(81);
  });

  it("start from the top row, with the start state's ● on it", () => {
    expect(stateDiagram(KINDS_STATE).split("\n")[0].trim()).toBe("●");
  });

  it("are drawn the same way as flowcharts' arrows back up", () => {
    expect(flowchart("A -> B -> C\nC -> A: retry")).toBe(stateDiagram("A -> B -> C\nC -> A: retry"));
  });
});

const KINDS_STATE = "[*] -> Idle\nIdle -> Running: start\nRunning -> Paused: pause\nPaused -> Running: resume\nRunning -> Running: tick\nRunning -> Idle: stop\nRunning -> [*]: crash";

describe("diagram fixes from testing", () => {
  it("layers: one box above a split row joins all of its boxes", () => {
    const rows = layers("Top\nL | R\nBottom").split("\n");
    expect(rows[2]).toBe("└─────────┬────────┘");
    expect(rows[3]).toBe("     ┌────┴────┐");
    expect(rows[7]).toBe("└────┬───┘ └───┬───┘");
    expect(rows[8]).toBe("     └────┬────┘");
    expect(rows.join("\n")).not.toMatch(/┘│└/);
  });

  it("layers: every label has a space each side", () => {
    expect(layers("API | Worker").split("\n")[1]).toBe("│ API  │ │ Worker  │");
    expect(layers("Browser\nAuth | Masking | Reports")).toContain("│ Masking │");
  });

  it("flowchart: a long arrow's label is by the box it leaves", () => {
    const art = flowchart("Request -> Cache hit?\nCache hit? -> Return cached: yes\nCache hit? -> Query DB: no\nQuery DB -> Store in cache -> Return cached");
    expect(art).toMatch(/│ no +│ yes/);
  });

  it("warn about arrows the diagrams don't read, and trees indented unevenly", () => {
    expect(diagramWarnings("sequence", "A => B: hi")[0]).toContain("“=>” isn't an arrow");
    expect(diagramWarnings("flow", "A --> B")[0]).toContain("“-->” isn't an arrow");
    expect(diagramWarnings("sequence", "A -> B: x\nB ..> A: y\nparticipant C")).toEqual([]);
    expect(diagramWarnings("flow", "Lonely box")).toEqual([]);
    expect(diagramWarnings("tree", "root\n\ta\n   b")[0]).toContain("indented 3 spaces");
    expect(diagramWarnings("tree", "root\n  a\n    b\n  c")).toEqual([]);
  });
});

describe("joined arrows and nearby lines", () => {
  it("labels of arrows that join sit on each box's own line, above the join", () => {
    const rows = stateDiagram("[*] -> A\nA -> B: go\n[*] -> C\nC -> B: go").split("\n");
    const at = rows.findIndex((r) => /│ go +│ go/.test(r));
    expect(at).toBeGreaterThan(0);
    expect(rows[at + 1]).toMatch(/└─+┬─+┘/);
    const three = flowchart("a -> b: one\nc -> b: two\nd -> b: three\nb -> e");
    expect(three).toMatch(/│ one +│ two +│ three/);
  });

  it("a line into a box never runs one column beside the line it comes from", () => {
    const art = stateDiagram("[*] -> Queued\nQueued -> Running: pick up\nRunning -> Running: next batch\nRunning -> Succeeded: done\nRunning -> Failed: error\nFailed -> Queued: retry\nRunning -> Cancelled: cancel\nQueued -> Cancelled: cancel\nSucceeded -> [*]\nCancelled -> [*]");
    expect(art).not.toMatch(/┬┴|┴┬/);
  });
});

describe("adversarial round", () => {
  it("sequence: a label sits in the gap its arrow leaves by, off other lifelines", () => {
    const rows = sequence("participant C\nA -> B: hi\nB -> C: yo").split("\n");
    const label = rows.find((r) => r.includes("yo"))!;
    expect(label).toMatch(/│ +│ +yo +│/);
  });

  it("sequence: a dashed self-call is dashed", () => {
    expect(sequence("A ..> A: x").split("\n").slice(3, 5)).toEqual(["  ├╌╌┐ x", "  ├◀╌┘"]);
  });

  it("layers: rows split differently are joined through one line, every box connected", () => {
    const rows = layers("Top\nL1 | L2\nR1 | R2 | R3\nBottom").split("\n");
    expect(rows[8]).toBe("   ┌─┴────┬────┴─┐");
    expect(rows[9]).toBe("   ▼      ▼      ▼");
  });

  it("bar: numbers as people write them, shown as written, and a warning for mixed units", () => {
    const rows = render("bar", "A: 1,000\nB: 1_000\nC: 2e3\nD: 0.001\nE: 1,5").split("\n");
    expect(rows[2]).toMatch(/^C │█{40} 2e3$/);
    expect(rows[0]).toMatch(/│█{20} +1,000$/);
    expect(rows[1]).toMatch(/│█{20} +1_000$/);
    expect(rows[3]).toMatch(/ 0\.001$/);
    expect(diagramWarnings("bar", "A: 10 ms\nB: 2 s")).toEqual([expect.stringContaining("different units (ms, s)")]);
  });

  it("line: an empty value is a gap, and the values after it stay in place", () => {
    const rows = render("line", "x: 1, 2, 3\nA: 1, , 3").split("\n").slice(0, 12);
    // The 3 is at x = 3 (the last column), the 1 at x = 1, and nothing between.
    const width = Math.max(...rows.map((r) => r.length));
    expect(rows.filter((r) => r.length === width && r.endsWith("●"))).toHaveLength(1);
    expect(rows.filter((r) => /[┤│]●/.test(r))).toHaveLength(1);
    expect(rows.join("")).not.toMatch(/[─│╭╮╰╯]{3}/);
    expect(diagramWarnings("line", "x: 1, 2, 3\nA: 1, , 3")).toEqual([]);
    expect(diagramWarnings("line", "x: 1\nA: 1\nB: 1\nC: 1\nD: 1\nE: 1")).toEqual([expect.stringContaining("5 series")]);
  });

  it("flow: an empty label is no label, and an arrow with an empty end is warned about", () => {
    expect(flowchart("A -> B: ")).toBe(flowchart("A -> B"));
    expect(diagramWarnings("flow", "-> C\nD ->")).toHaveLength(2);
    expect(diagramWarnings("timeline", "2026: Start\nno colon")).toEqual([expect.stringContaining("no “when: what”")]);
  });
});

describe("two-way lines into a crowded box", () => {
  it("keep both labels where another line comes into the same box", () => {
    const src = "[*] -> Closed\nClosed -> Open: failures > 5\nOpen -> HalfOpen: timeout\nHalfOpen -> Closed: success\nHalfOpen -> Open: failure";
    const art = stateDiagram(src);
    expect(art).toContain("▼ timeout");
    expect(art).toContain("▲ failure");
    expect(diagramWarnings("state", src)).toEqual([]);
    // Lines join a wide box two columns from its corners.
    expect(art).not.toMatch(/┌─*┴┐|┌┴─*┐/);
  });
});

describe("labels and lines", () => {
  it("a state machine's label keeps a space from every line", () => {
    const art = stateDiagram("[*] -> Queued\nQueued -> Running: pick up\nRunning -> Running: next batch\nRunning -> Succeeded: done\nRunning -> Failed: error\nFailed -> Queued: retry\nRunning -> Cancelled: cancel\nQueued -> Cancelled: cancel\nSucceeded -> [*]\nCancelled -> [*]");
    expect(art).not.toMatch(/[a-z][│┤├┼]/);
    expect(art).not.toMatch(/[│┤├┼][a-z]/);
  });
});

describe("flowchart width", () => {
  // Width first, then crossings: these may not creep back up.
  const widest = (art: string) => Math.max(...art.split("\n").map((l) => [...l].length));
  it("keeps the examples narrow, drawing their arrows back up with no notes", () => {
    const form = flowchart("Submit form -> Validate input\nValidate input -> Show errors: invalid fields found\nShow errors -> Submit form: user fixes them\nValidate input -> Save to database: all fields valid\nSave to database -> Send confirmation email\nSave to database -> Show errors: database rejected it\nSend confirmation email -> Done");
    expect(widest(form)).toBeLessThanOrEqual(57);
    // A lane's long label wraps: its last line on the arrow's row.
    expect(form).toMatch(/user fixes │\n.*├─ them ─+┘/);
    expect(form).not.toContain("↺");
    expect(crossings(form)).toBe(0);
    expect(widest(flowchart("Request -> Cache hit?\nCache hit? -> Return cached: yes\nCache hit? -> Query DB: no\nQuery DB -> Store in cache -> Return cached"))).toBeLessThanOrEqual(25);
    expect(widest(flowchart("A -> B -> C\nC -> A: retry"))).toBeLessThanOrEqual(15);
    expect(widest(flowchart("Root -> A\nRoot -> B\nRoot -> C\nRoot -> D\nRoot -> E\nRoot -> F\nRoot -> G\nRoot -> H"))).toBeLessThanOrEqual(47);
    expect(widest(flowchart("Start -> X: one\nStart -> Y: two\nStart -> Z: three\nX -> End\nY -> End\nZ -> End"))).toBeLessThanOrEqual(29);
  });
});

describe("flowcharts never join different boxes' lines", () => {
  // Each line (as drawn, ┼ and the rest) followed from a box: the boxes it
  // reaches must be the ones its arrows go to.
  it("a box with other arrows enters a shared box by a column of its own, and crossings hop", () => {
    const art = render("flow", "Editor -> Native app: Tauri commands\nEditor -> Collaboration: live rooms\nNative app -> Collaboration: sync\nNative app -> Local AI: starts the helper\nThe simplesaurus command -> Local AI: once per command");
    // Two arrows into each of Collaboration and Local AI, side by side, none shared.
    const heads = art.split("\n").find((l) => l.includes("▼ ▼"))!;
    expect(heads.match(/▼/g)).toHaveLength(4);
    expect(art).not.toContain("┼");
  });

  it("boxes with nowhere else to go may still share a line into one box", () => {
    const art = render("flow", "A -> Done\nB -> Done\nC -> Done");
    expect(art.match(/▼/g)).toHaveLength(1);
  });
});
