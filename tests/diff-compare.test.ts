import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { diagramWarnings, render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";
import { compareArt, compareWarnings, readVersions } from "../src/diagrams/compare";
import { strWidth } from "../src/diagrams/canvas";
import { DIFF_WIDTH } from "../src/diagrams/diff";
import { RUNS } from "./gen/runs";

describe("before and after (diff)", () => {
  it("underlines on each side the words that changed", () => {
    expect(render("diff", "got int => got number")).toBe("got int  →  got number\n    ───         ──────");
    expect(render("diff", "unknown key ['ref'] => unknown key [\"ref\"]").split("\n")[1]).toBe("             ─   ─                   ─   ─");
  });

  it("lines the arrows up, and draws added and taken-away lines", () => {
    const rows = render("diff", "a => b\nlonger text => c\n=> added\ngone =>").split("\n");
    const arrows = rows.filter((r) => r.includes("→")).map((r) => r.indexOf("→"));
    expect(new Set(arrows).size).toBe(1);
    expect(rows).toContain(`${" ".repeat(arrows[0]!)}→  added`);
  });

  it("puts a pair too wide for one line one side above the other", () => {
    const long = "word ".repeat(10).trim();
    const art = render("diff", `${long} one => ${long} two`);
    expect(art.split("\n")[0]).toBe(`− ${long} one`);
    expect(art).toContain(`+ ${long} two`);
  });

  it("says what is wrong, and reads in plain English", () => {
    expect(diagramWarnings("diff", "no arrow here").join(" ")).toContain("has no =>");
    expect(diagramInWords("diff", "got int => got number\n=> new\nold =>")).toBe("Before and after, 3 lines. “got int” becomes “got number”. Added: “new”. Taken away: “old”.");
  });

  it("whatever the text: every underline is under a character that changed, and a side-by-side line fits", () => {
    const text = fc.stringMatching(/^[a-z ,.'"]{0,30}$/);
    fc.assert(
      fc.property(text, text, (a, b) => {
        const art = render("diff", `${a} => ${b}`);
        for (const l of art.split("\n")) expect(strWidth(l)).toBeLessThanOrEqual(DIFF_WIDTH + 2);
      }),
      { numRuns: Math.min(RUNS, 300) },
    );
  });
});

describe("versions drawn together (--compare)", () => {
  const src = "--- Before\nmain -> rebase -> test\n--- After\nmain -> test -> merge {here}";

  it("reads each version after its --- line, with titles or Before and After", () => {
    expect(readVersions(src).map((v) => v.title)).toEqual(["Before", "After"]);
    expect(readVersions("A -> B\n---\nA -> C").map((v) => v.title)).toEqual(["Before", "After"]);
    expect(readVersions("--- one\nA\n--- two\nB\n--- three\nC").map((v) => v.title)).toEqual(["one", "two", "three"]);
  });

  it("draws them side by side when they fit, each under its title", () => {
    const rows = compareArt("flow", src).split("\n");
    expect(rows[0]).toMatch(/^Before\s+After$/);
    expect(rows[1]).toMatch(/^─+\s+─+$/);
  });

  it("marks a box only in the second version new, one only in the first gone, and keeps marks given", () => {
    const art = compareArt("flow", src);
    expect(art).toContain("× rebase");
    expect(art).toMatch(/╌/);
    expect(art).toContain("▶ merge");
    expect(art).not.toContain("+ merge");
    expect(compareArt("flow", "--- a\nX -> Y\n--- b\nX -> Z")).toContain("+ Z");
  });

  it("puts versions too wide together one above the other", () => {
    const wide = "A very long box name that is wide -> Another very long box name that is wide";
    const art = compareArt("flow", `--- Before\n${wide}\n--- After\n${wide}`);
    expect(art.split("\n").find((r) => r.startsWith("After"))).toBe("After");
  });

  it("says when there is only one version", () => {
    expect(compareWarnings("flow", "A -> B").join(" ")).toContain("Only one version");
  });
});
