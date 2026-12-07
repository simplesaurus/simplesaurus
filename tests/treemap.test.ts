import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { diagramWarnings, render } from "../src/diagrams/render";
import { TREEMAP_PARTS, TREEMAP_WIDTH, treemapParts } from "../src/diagrams/treemap";
import { strWidth } from "../src/diagrams/canvas";
import { RUNS } from "./gen/runs";

const draw = (src: string) => render("treemap", src);

describe("proportional rectangles", () => {
  it("gives each part a rectangle with its name, value and share", () => {
    const art = draw("Rust: 120 kloc\nTypeScript: 80 kloc");
    expect(art).toContain("Rust");
    expect(art).toContain("120 kloc (60%)");
    expect(art).toContain("80 kloc (40%)");
    // Two parts side by side: Rust's is the wider, about 60% of the width.
    const top = art.split("\n")[0]!;
    expect(top.indexOf("┬") / top.length).toBeGreaterThan(0.55);
    expect(top.indexOf("┬") / top.length).toBeLessThan(0.65);
  });

  it("names a part too small for its label underneath, by a letter", () => {
    const art = draw("Rust: 120 kloc\nTypeScript: 85 kloc\nPython: 40 kloc\nSQL: 22 kloc\nShell scripts and glue: 6 kloc");
    expect(art).toMatch(/\n\na {2}Shell scripts and glue: 6 kloc \(2%\)$/);
  });

  it("draws the largest first, and the smallest together past twelve", () => {
    const src = Array.from({ length: 16 }, (_, i) => `Item ${i + 1}: ${i + 1}`).join("\n");
    const parts = treemapParts(src);
    expect(parts).toHaveLength(TREEMAP_PARTS);
    expect(parts[0]!.label).toBe("Item 16");
    expect(parts.at(-1)!.label).toBe("Other (5)");
    expect(parts.at(-1)!.value).toBe(15);
    expect(diagramWarnings("treemap", src).join(" ")).toContain("drawn together as “Other”");
  });

  it("says what it can't draw", () => {
    const w = diagramWarnings("treemap", "A: 5 ms\nB: 0\nC\nD: 3 s").join("\n");
    expect(w).toContain("“B” is 0");
    expect(w).toContain("“C” has no value");
    expect(w).toContain("different units");
    expect(draw("B: 0")).toBe("");
  });

  it("whatever the values: fits its width, and every part is in the drawing", () => {
    const part = fc.tuple(fc.stringMatching(/^[A-Za-z][A-Za-z ]{0,18}[A-Za-z]$/), fc.double({ min: 0.001, max: 1e6, noNaN: true }));
    fc.assert(
      fc.property(fc.uniqueArray(part, { minLength: 1, maxLength: 20, selector: (p) => p[0] }), (rows) => {
        const src = rows.map(([l, v]) => `${l}: ${v}`).join("\n");
        const art = draw(src);
        const [drawing = "", key = ""] = art.split("\n\n");
        for (const l of drawing.split("\n")) expect(strWidth(l)).toBe(TREEMAP_WIDTH);
        for (const p of treemapParts(src)) expect(art).toContain(p.label);
        // A letter in the drawing for every lettered line under it.
        for (const m of key.matchAll(/^([a-z]\d*) {2}/gm)) expect(drawing).toMatch(new RegExp(`[│ ]${m[1]}[│ ]`));
      }),
      { numRuns: Math.min(RUNS, 300) },
    );
  });
});
