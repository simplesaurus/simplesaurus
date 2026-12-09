import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { diagramWarnings, render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";
import { strWidth } from "../src/diagrams/canvas";
import { SCATTER_H, readScatter } from "../src/diagrams/scatter";
import { RUNS } from "./gen/runs";

const src = "x: share of words read %\ny: score\nNo GLiNER: 0, 0.892\nWhere unsure: 61, 0.907\nEverywhere: 100, 0.911";

describe("scatter chart", () => {
  it("places each point by its two numbers, lettered, with the axes' ends labelled", () => {
    const rows = render("scatter", src).split("\n");
    expect(rows[0]).toBe("score");
    expect(rows[1]).toMatch(/^0\.911 ┤ +C$/);
    expect(rows[SCATTER_H]).toBe("0.892 ┤A");
    expect(rows[SCATTER_H + 2]).toMatch(/^ +0 +50 +100$/);
    expect(rows).toContain("B  Where unsure (61, 0.907)");
    // B is about 61% of the way across.
    const b = rows.find((r) => /│ +B$/.test(r))!;
    const across = (b.indexOf("B") - b.indexOf("│") - 1) / 47;
    expect(across).toBeGreaterThan(0.58);
    expect(across).toBeLessThan(0.64);
  });

  it("puts a second point in the same place beside the first", () => {
    const art = render("scatter", "A: 1, 1\nB: 1, 1\nC: 2, 2");
    expect(art).toMatch(/AB/);
  });

  it("says what is wrong, and reads in plain English", () => {
    expect(diagramWarnings("scatter", "A: 1\nB: one, two").join(" ")).toContain("should be a name and two numbers");
    expect(diagramWarnings("scatter", "x: cost").join(" ")).toContain("No points");
    expect(diagramInWords("scatter", src)).toBe("Scatter chart of 3 points, score against share of words read %. No GLiNER: share of words read % 0, score 0.892. Where unsure: share of words read % 61, score 0.907. Everywhere: share of words read % 100, score 0.911. The highest score is Everywhere's, 0.911.");
  });

  it("whatever the points: every point is drawn, and it fits 80 columns", () => {
    const n = fc.double({ min: -1e4, max: 1e4, noNaN: true }).map((v) => Math.round(v * 100) / 100);
    fc.assert(
      fc.property(fc.array(fc.tuple(n, n), { minLength: 1, maxLength: 26 }), (pts) => {
        const s = pts.map(([x, y], i) => `P${i}: ${x}, ${y}`).join("\n");
        const art = render("scatter", s);
        const plot = art.split("\n\n")[0]!;
        for (const p of readScatter(s).points.keys()) expect(plot).toContain("ABCDEFGHIJKLMNOPQRSTUVWXYZ"[p]);
        for (const l of art.split("\n")) expect(strWidth(l)).toBeLessThanOrEqual(80);
      }),
      { numRuns: Math.min(RUNS, 200) },
    );
  });
});
