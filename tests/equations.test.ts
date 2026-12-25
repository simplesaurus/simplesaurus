// Handwritten equations: the ink as the model takes it, and the likeliest
// LaTeX from what the model says. The model itself isn't here (it is
// downloaded): a made-up one stands in for it.
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { latexOf, likeliest, type Next } from "../src/equations/decode";
import { modelInput, MOST_POINTS, PER_POINT, type Spot } from "../src/equations/strokes";
import { RUNS } from "./gen/runs";

const spot = fc.record({ x: fc.integer({ min: -3000, max: 3000 }), y: fc.integer({ min: -3000, max: 3000 }) });
const ink = fc.array(fc.array(spot, { minLength: 1, maxLength: 12 }), { minLength: 1, maxLength: 6 });

describe("ink for the model", () => {
  it("is numbers only, never too many, each stroke with one start and one end", () => {
    fc.assert(
      fc.property(ink, (strokes) => {
        const out = modelInput(strokes);
        expect(out.length % PER_POINT).toBe(0);
        const n = out.length / PER_POINT;
        expect(n).toBeLessThanOrEqual(MOST_POINTS);
        expect(out.every((v) => Number.isFinite(v))).toBe(true);
        if (n < MOST_POINTS) for (const mark of [4, 5]) expect(out.filter((_, i) => i % PER_POINT === mark).reduce((a, b) => a + b, 0)).toBe(strokes.length);
      }),
      { numRuns: RUNS },
    );
  });

  it("is the same wherever it was written and however large", () => {
    const at = (s: Spot[][], k: number, dx: number, dy: number) => s.map((p) => p.map(({ x, y }) => ({ x: x * k + dx, y: y * k + dy })));
    fc.assert(
      fc.property(ink, fc.integer({ min: -500, max: 500 }), (strokes, d) => {
        const [a, b] = [modelInput(strokes), modelInput(at(strokes, 2, d, -d))];
        expect(b.length).toBe(a.length);
        expect(a.reduce((most, v, i) => Math.max(most, Math.abs(v - (b[i] ?? NaN))), 0)).toBeLessThan(1e-3);
      }),
      { numRuns: Math.min(RUNS, 1000) },
    );
  });

  it("is nothing for nothing, and a dot is one point", () => {
    expect(modelInput([[]]).length).toBe(0);
    expect([...modelInput([[{ x: 5, y: 5 }]])]).toEqual([0, 0, 0, 0, 1, 1, 0, 0]);
  });
});

describe("the likeliest LaTeX", () => {
  /** A model that knows only what follows each token, as shares of 1. */
  const model = (follows: Record<number, Record<number, number>>, size = 8): Next => async (written) =>
    Float32Array.from(written.flatMap((t) => Array.from({ length: size }, (_, i) => Math.log(follows[t.at(-1)!]?.[i] ?? 1e-9))));

  it("follows more than one start: the likeliest first token can lead nowhere good", async () => {
    // 3 looks best, then nothing after it does; 4 then 5 is likelier in all.
    const next = model({ 1: { 3: 0.6, 4: 0.4 }, 3: { 5: 0.3, 6: 0.3, 7: 0.4 }, 4: { 5: 0.99 }, 5: { 2: 1 }, 6: { 2: 1 }, 7: { 2: 1 } });
    expect(await likeliest(next, 1)).toEqual([3, 7]);
    expect(await likeliest(next, 3)).toEqual([4, 5]);
  });

  it("ends, even with a model that never does", async () => {
    expect((await likeliest(model({ 1: { 3: 1 }, 3: { 3: 1 } }), 3)).length).toBeLessThanOrEqual(160);
  });

  it("stops when it isn't wanted any more", async () => {
    let asked = 0;
    await likeliest(async (w) => (asked++, model({ 1: { 3: 1 }, 3: { 3: 1 } })(w)), 2, () => asked >= 4);
    expect(asked).toBe(4);
  });
});

describe("tokens as LaTeX", () => {
  it.each([
    [["\\alpha", "x"], "\\alpha x"],
    [["\\frac", "{", "1", "}", "{", "x", "}"], "\\frac{1}{x}"],
    [["s", "i", "n", "x"], "\\sin x"],
    [["s", "i", "n", "h", "x"], "\\sinh x"],
    [["a", "s", "i", "n"], "asin"],
    [["\\pi", "2"], "\\pi2"],
    [["l", "n", "(", "x", ")"], "\\ln(x)"],
  ])("%j is %s", (tokens, tex) => expect(latexOf(tokens)).toBe(tex));
});
