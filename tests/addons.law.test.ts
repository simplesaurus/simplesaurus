// Laws for what add-ons send (src/addons/protocol.ts), tried on generated
// cases: edits to a document, and the lines a connection reads.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { Connection, applyEdits, lineSplitter, versionOf } from "../src/addons/protocol";
import { RUNS } from "./gen/runs";

const text = fc.string({ unit: fc.constantFrom("a", "b", " ", "\n", "é", "日", "😀", "`"), maxLength: 40 });

/** A text and edits that don't overlap, as an add-on would make them. */
const edited = text.chain((t) =>
  fc
    .uniqueArray(fc.nat({ max: t.length }), { maxLength: 8 })
    .chain((cuts) => {
      const at = [...cuts].sort((a, b) => a - b);
      // Pairs of cuts are ranges; each range is replaced or kept.
      const ranges = at.flatMap((c, i) => (i % 2 === 0 ? [{ from: c, to: at[i + 1] ?? c }] : []));
      return fc.tuple(fc.constant(t), fc.tuple(...ranges.map((r) => text.map((insert) => ({ ...r, insert })))), fc.boolean());
    }),
);

describe("the law of an add-on's edits", () => {
  it("all at once, in any order, is the same as one at a time from the end", () => {
    fc.assert(
      fc.property(edited, ([t, edits, reversed]) => {
        const given = reversed ? [...edits].reverse() : edits;
        let byHand = t;
        for (const e of [...edits].sort((a, b) => b.from - a.from)) byHand = byHand.slice(0, e.from) + e.insert + byHand.slice(e.to);
        expect(applyEdits(t, given)).toBe(byHand);
      }),
      { numRuns: RUNS },
    );
  });

  it("no edits is the same text, and the same version", () => {
    fc.assert(
      fc.property(text, (t) => {
        expect(applyEdits(t, [])).toBe(t);
        expect(versionOf(applyEdits(t, []))).toBe(versionOf(t));
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the law of a connection's lines", () => {
  it("lines arrive whole however the stream is cut", () => {
    const lines = fc.array(fc.string({ unit: fc.constantFrom("a", "{", "}", '"', "é", " "), maxLength: 12 }), { maxLength: 6 });
    fc.assert(
      fc.property(lines, fc.array(fc.nat({ max: 80 }), { maxLength: 6 }), (want, cuts) => {
        const stream = want.map((l) => l + "\n").join("");
        const got: string[] = [];
        const feed = lineSplitter((l) => got.push(l));
        let at = 0;
        for (const c of [...cuts.map((c) => Math.min(c, stream.length))].sort((a, b) => a - b)) {
          feed(stream.slice(at, c));
          at = c;
        }
        feed(stream.slice(at));
        expect(got).toEqual(want);
      }),
      { numRuns: RUNS },
    );
  });

  it("whatever line comes in, the connection doesn't throw, and still answers", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(fc.oneof(fc.string(), fc.json()), { maxLength: 5 }), async (junk) => {
        let toB = (_: string) => {};
        const a = new Connection((l) => queueMicrotask(() => toB(l)));
        const b = new Connection((l) => queueMicrotask(() => a.receive(l)), { ping: () => "pong" });
        toB = (l) => b.receive(l);
        for (const j of junk) {
          a.receive(j);
          b.receive(j);
        }
        expect(await a.request("ping")).toBe("pong");
      }),
      { numRuns: Math.min(RUNS, 200) },
    );
  });
});
