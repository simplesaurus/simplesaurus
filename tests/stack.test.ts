import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { diagramWarnings, render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";
import { plainArt } from "../src/diagrams/ascii";
import { STACK_WIDTH, SHADES, readStack } from "../src/diagrams/stack";
import { strWidth } from "../src/diagrams/canvas";
import { RUNS } from "./gen/runs";

const bar = (row: string) => row.slice(row.indexOf("│") + 1, row.indexOf("│") + 1 + STACK_WIDTH);

describe("stacked bars", () => {
  it("splits a bar into its parts in proportion, each shaded, named underneath with its value", () => {
    const art = render("stack", "Disk: Docker 40, cargo 23, /home 26, free 7 GB");
    const [row, , key] = art.split("\n");
    expect(row).toMatch(/ 96 GB$/);
    expect(bar(row!).replace(/ /g, "")).toBe("█".repeat(20) + "▓".repeat(12) + "▒".repeat(13) + "░".repeat(3));
    expect(key).toBe("█ Docker 40   ▓ cargo 23   ▒ /home 26   ░ free 7");
  });

  it("draws every bar on one scale, a part the same shade in every bar", () => {
    const rows = render("stack", "A: x 30, y 10\nB: y 20").split("\n");
    expect(bar(rows[0]!).trim()).toHaveLength(STACK_WIDTH);
    expect(bar(rows[1]!).trim()).toBe("▓".repeat(STACK_WIDTH / 2));
    expect(rows.at(-1)).toBe("█ x   ▓ y");
  });

  it("keeps a number as written, keeps thousands together, and draws a target line", () => {
    const art = render("stack", "existing: 0.892\nGPU: 0.954\nCount: 15,768\ntarget: 0.954");
    expect(art).toContain("0.892");
    expect(readStack("Count: 15,768").bars[0]!.total).toBe(15768);
    const rows = render("stack", "existing: 0.892\n+GLiNER: 0.911\ntarget: 0.954").split("\n");
    const at = rows[0]!.indexOf("┃");
    expect(rows[1]!.indexOf("┃")).toBe(at);
    expect(rows[2]).toContain("target 0.954");
  });

  it("says what is wrong", () => {
    const w = diagramWarnings("stack", "A: x 1, y\nB: -3\ntarget: soon").join(" ");
    expect(w).toContain("“y” in “A” has no number");
    expect(w).toContain("is negative");
    expect(w).toContain("target should be a number");
    expect(diagramWarnings("stack", "A: a 1, b 1, c 1, d 1, e 1, f 1").join(" ")).toContain(`more than the ${SHADES.length} shades`);
  });

  it("reads in plain English with each part's share", () => {
    expect(diagramInWords("stack", "Today: no ticket 125, on a ticket 80 min\ntarget: 200")).toBe("Stacked bars, 1 bar. Today: 205 min in all, no ticket 125 (61%), on a ticket 80 (39%). The target is 200.");
  });

  it("whatever the parts: every bar fits, the longest fills the width, and plain characters keep columns", () => {
    const part = fc.tuple(fc.constantFrom("a", "b", "c", "d"), fc.integer({ min: 0, max: 1000 }));
    const row = fc.tuple(fc.stringMatching(/^[A-Za-z]{1,10}$/), fc.array(part, { minLength: 1, maxLength: 4 }));
    fc.assert(
      fc.property(fc.uniqueArray(row, { minLength: 1, maxLength: 6, selector: (r) => r[0] }), (rows) => {
        const src = rows.map(([l, ps]) => `${l}: ${ps.map(([n, v]) => `${n} ${v}`).join(", ")}`).join("\n");
        const art = render("stack", src);
        const plain = plainArt(art);
        expect(plain.split("\n").map((l) => [...l].length)).toEqual(art.split("\n").map((l) => [...l].length));
        for (const l of art.split("\n")) expect(strWidth(l)).toBeLessThanOrEqual(80);
        const { bars } = readStack(src);
        if (Math.max(...bars.map((b) => b.total)) > 0) expect(art.split("\n").some((l) => l.includes("│") && bar(l).trimEnd().length === STACK_WIDTH)).toBe(true);
      }),
      { numRuns: Math.min(RUNS, 300) },
    );
  });
});
