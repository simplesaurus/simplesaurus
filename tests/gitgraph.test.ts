import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { diagramWarnings, render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";
import { strWidth } from "../src/diagrams/canvas";
import { GITGRAPH_WIDTH, readGitgraph } from "../src/diagrams/gitgraph";
import { RUNS } from "./gen/runs";

describe("git graph", () => {
  it("draws branches as rows of commits, a branch's start from the commit it leaves", () => {
    const rows = render("gitgraph", "main: a, b, c\nfeature: from a, d, e, here").split("\n");
    expect(rows[0]).toBe("main     ●───●───●");
    expect(rows[1]).toBe("         │");
    expect(rows[2]).toBe("feature  └───●───●  ▶ here");
  });

  it("brings each merge in along the row between, each on its own stretch", () => {
    const rows = render("gitgraph", "release: r1, r2, r3\nDM-5718: from r1, a, merge r2, b, merge r3, here").split("\n");
    expect(rows[1]).toBe("         │   └───┐   └───┐");
    expect(rows[2]).toMatch(/^DM-5718  └───●───●───●───●  ▶ here$/);
  });

  it("draws a run not shown as ···, a here mid-branch as ▶, and a note at the end", () => {
    const art = render("gitgraph", "main: a, b\nmine: from b, c, ..., d, here, (61 commits)");
    expect(art).toContain("···");
    expect(art).toContain("▶ here  (61 commits)");
    expect(render("gitgraph", "main: a, here, b")).toBe("main  ▶───●");
    expect(readGitgraph("x: a, (ahead 3, behind 3)").branches[0]!.note).toBe("ahead 3, behind 3");
  });

  it("says what is wrong", () => {
    const w = diagramWarnings("gitgraph", "main: a\nf: from zz, b, merge yy").join(" ");
    expect(w).toContain("“zz”");
    expect(w).toContain("“yy”");
    expect(diagramWarnings("gitgraph", "main: a, from b").join(" ")).toContain("put it first");
  });

  it("reads in plain English", () => {
    expect(diagramInWords("gitgraph", "main: a, b\nfeature: from a, c, merge b, here")).toBe("Git graph of 2 branches. main has 2 commits: a, b. feature starts from a and has 2 commits: c, a merge of b. You are here.");
  });

  it("whatever the branches: fits its width while it can, and draws every commit", () => {
    const branch = fc.array(fc.constantFrom("c", "...", "merge m0", "here"), { minLength: 1, maxLength: 6 });
    fc.assert(
      fc.property(fc.array(branch, { minLength: 1, maxLength: 4 }), (bs) => {
        let n = 0;
        const src = bs.map((items, i) => `b${i}: ${i ? "from m0, " : ""}${items.map((it) => (it === "c" ? `c${n++}` : it)).join(", ")}`).join("\n").replace(/^b0: /, "b0: m0, ");
        const art = render("gitgraph", src);
        const { commits } = readGitgraph(src);
        expect((art.match(/[●▶]/g) ?? []).length + (art.match(/···/g) ?? []).length).toBeGreaterThanOrEqual(commits.size);
        if (!diagramWarnings("gitgraph", src).some((w) => w.includes("wide"))) for (const l of art.split("\n")) expect(strWidth(l)).toBeLessThanOrEqual(GITGRAPH_WIDTH);
      }),
      { numRuns: Math.min(RUNS, 200) },
    );
  });
});
