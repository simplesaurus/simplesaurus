import { describe, expect, it } from "vitest";
import { diagramWarnings, render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";

const src = "Coding: DM-5714 @dm-5714, none DM-5910\nCode Review: DM-5718 @dm-5718\nIn Test:\nWaiting Merge: here DM-6037 @dm-6038";

describe("board", () => {
  it("draws columns of cards under their names, all columns as wide", () => {
    const rows = render("board", src).split("\n");
    expect(rows[0]).toMatch(/^Coding\s+Code Review\s+In Test\s+Waiting Merge$/);
    const starts = ["Coding", "Code Review", "In Test", "Waiting Merge"].map((n) => rows[0]!.indexOf(n));
    expect(new Set(starts.slice(1).map((s, i) => s - starts[i]!)).size).toBe(1);
    expect(rows[3]).toMatch(/^│ DM-5714\s+│\s+│ DM-5718\s+│\s+║ ▶ DM-6037\s+║$/);
    expect(rows[4]).toContain("│ @dm-5714");
  });

  it("draws here double and none dashed, with a key", () => {
    const art = render("board", src);
    expect(art).toMatch(/╔═+╗/);
    expect(art).toMatch(/┌╌+┐/);
    expect(art).toContain("╎ · DM-5910");
    expect(art.split("\n").at(-1)).toBe("▶ here   · none");
  });

  it("says what is wrong, and reads in plain English", () => {
    expect(diagramWarnings("board", "")).toContain("No columns: add a line like “Coding: DM-5714 @dm-5714, DM-5910”.");
    const wide = Array.from({ length: 6 }, (_, i) => `Column ${i}: a card with a long title`).join("\n");
    expect(diagramWarnings("board", wide).join(" ")).toContain("more than 80");
    expect(diagramInWords("board", src)).toBe("Board with 4 columns and 4 cards. Coding: DM-5714, dm-5714; DM-5910, none. Code Review: DM-5718, dm-5718. In Test: empty. Waiting Merge: DM-6037, here, dm-6038.");
  });
});
