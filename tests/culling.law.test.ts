// @vitest-environment jsdom
// Which blocks are drawn (culling.ts): the rules that choose, as laws over
// generated cases. What the browser then does with them is checked by the
// speed checks (perf/), which run the real editor.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { blocksBetween, cullRules, hiddenRanges, moved, settle, shownRanges, type Range } from "../src/culling";

const count = fc.integer({ min: 1, max: 60 });
const rangeIn = (n: number) => fc.tuple(fc.integer({ min: 0, max: n }), fc.integer({ min: 0, max: n })).map(([a, b]): Range => [Math.min(a, b), Math.max(a, b)]);
const blocksOf = (ranges: Range[]) => new Set(ranges.flatMap(([a, b]) => Array.from({ length: b - a }, (_, i) => a + i)));
const inOrderApart = (ranges: Range[]) => ranges.every(([a, b], i) => a < b && (i === 0 || ranges[i - 1]![1] < a));

describe("the blocks drawn", () => {
  it("are the window and what must be kept, as ranges in order that don't touch", () => {
    fc.assert(
      fc.property(count.chain((n) => fc.tuple(fc.constant(n), rangeIn(n), fc.array(fc.oneof(fc.integer({ min: -2, max: n + 2 }), rangeIn(n)), { maxLength: 6 }))), ([n, window, keep]) => {
        const shown = shownRanges(n, window, keep);
        expect(inOrderApart(shown)).toBe(true);
        const want = new Set<number>();
        for (const k of [window, ...keep]) for (let i = typeof k === "number" ? k : k[0]; i < (typeof k === "number" ? k + 1 : k[1]); i++) if (i >= 0 && i < n) want.add(i);
        expect(blocksOf(shown)).toEqual(want);
      }),
    );
  });

  it("and the blocks hidden are all the others", () => {
    fc.assert(
      fc.property(count.chain((n) => fc.tuple(fc.constant(n), fc.array(rangeIn(n), { maxLength: 5 }))), ([n, ranges]) => {
        const shown = shownRanges(n, [0, 0], ranges);
        const hidden = hiddenRanges(n, shown);
        expect(inOrderApart(hidden)).toBe(true);
        const both = [...blocksOf(shown), ...blocksOf(hidden)].sort((a, b) => a - b);
        expect(both).toEqual(Array.from({ length: n }, (_, i) => i));
      }),
    );
  });

  it("widened, every range starts and ends where it may, and nothing drawn is lost", () => {
    fc.assert(
      fc.property(count.chain((n) => fc.tuple(fc.constant(n), fc.array(rangeIn(n), { maxLength: 5 }), fc.array(fc.boolean(), { minLength: n + 1, maxLength: n + 1 }), fc.array(fc.boolean(), { minLength: n + 1, maxLength: n + 1 }))), ([n, ranges, starts, ends]) => {
        const shown = shownRanges(n, [0, 0], ranges);
        const out = settle(n, shown, (i) => starts[i]!, (i) => ends[i]!);
        expect(inOrderApart(out)).toBe(true);
        for (const i of blocksOf(shown)) expect(blocksOf(out).has(i)).toBe(true);
        for (const [a, b] of out) {
          expect(a === 0 || starts[a]).toBe(true);
          expect(b === n || ends[b]).toBe(true);
        }
      }),
    );
  });

  it("between two heights are the blocks any part of which lies there", () => {
    fc.assert(
      fc.property(fc.array(fc.integer({ min: 0, max: 50 }), { minLength: 1, maxLength: 40 }), fc.integer({ min: -20, max: 900 }), fc.integer({ min: 1, max: 300 }), (heights, from, span) => {
        const tops = [0];
        for (const h of heights) tops.push(tops[tops.length - 1]! + h);
        const to = from + span;
        const [a, b] = blocksBetween(tops, from, to);
        expect(a).toBeLessThan(b);
        expect(b).toBeLessThanOrEqual(heights.length);
        // Every block with some height between the two is among them.
        heights.forEach((h, i) => {
          if (h > 0 && tops[i]! < to && tops[i + 1]! > from) expect(i >= a && i < b, `block ${i}`).toBe(true);
        });
        // And none wholly outside is, but for the one block always given.
        if (b - a > 1) for (let i = a; i < b; i++) expect(tops[i]! < to && tops[i + 1]! >= from, `block ${i}`).toBe(true);
      }),
    );
  });

  it("after an edit are the same blocks, where they have moved to", () => {
    fc.assert(
      fc.property(
        count.chain((n) => fc.tuple(fc.constant(n), fc.array(rangeIn(n), { maxLength: 5 }), rangeIn(n), fc.integer({ min: 0, max: 5 }))),
        ([n, ranges, [from, was], added]) => {
          // Blocks named by number; the edit replaces from..was with `added` new ones.
          const old = Array.from({ length: n }, (_, i) => `b${i}`);
          const doc = [...old.slice(0, from), ...Array.from({ length: added }, (_, i) => `new${i}`), ...old.slice(was)];
          const shown = shownRanges(n, [0, 0], ranges);
          const after = moved(shown, from, was, from + added);
          const names = (rs: Range[], of: string[]) => [...blocksOf(rs)].map((i) => of[i]!).sort();
          expect(names(after, doc)).toEqual(names(shown, old).filter((b) => doc.includes(b)));
        },
      ),
    );
  });

  it("are hidden by rules that count the editor's children, with the space they took on the child after", () => {
    expect(cullRules(".e", [{ from: 3, to: 10, space: 512.5 }])).toBe(".e>:nth-child(n+4):nth-child(-n+10){display:none!important}.e>:nth-child(11){margin-top:512.500px!important}");
    // (Never `:nth-child(… of selector)`: culling.ts says why.)
    expect(cullRules(".e", [{ from: 0, to: 1, space: 0 }, { from: 5, to: 9, space: 1 }])).not.toContain(" of ");
  });
});
