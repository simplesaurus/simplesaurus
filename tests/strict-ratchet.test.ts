// The ratchet on stricter type checks (scripts/strict-ratchet.mjs): a
// file's count of objections may fall, never rise, and a new file has none.
import { describe, expect, it } from "vitest";
// @ts-expect-error a script, without types
import { objections, readBaseline, risen, writeBaseline } from "../scripts/strict-ratchet.mjs";

const out = [
  "src/a.ts(3,5): error TS2532: Object is possibly 'undefined'.",
  "  Type 'undefined' is not assignable to type 'string'.",
  "src/a.ts(9,1): error TS18048: 'x' is possibly 'undefined'.",
  "src\\b.ts(1,1): error TS2322: Type 'string | undefined' is not assignable to type 'string'.",
  "",
].join("\n");

describe("the ratchet on stricter type checks", () => {
  it("counts each file's objections, not the lines that explain one, with one spelling of a path on every system", () => {
    const found: Map<string, string[]> = objections(out);
    expect([...found].map(([f, l]) => [f, l.length])).toEqual([["src/a.ts", 2], ["src/b.ts", 1]]);
  });

  it("lets a count fall and stops it rising, in an old file or a new one", () => {
    const baseline = readBaseline("2 src/a.ts\n1 src/b.ts\n");
    expect(risen(new Map([["src/a.ts", 1]]), baseline)).toEqual([]);
    expect(risen(new Map([["src/a.ts", 2], ["src/b.ts", 1]]), baseline)).toEqual([]);
    expect(risen(new Map([["src/a.ts", 3]]), baseline)).toEqual([{ file: "src/a.ts", now: 3, allowed: 2 }]);
    expect(risen(new Map([["src/new.ts", 1]]), baseline)).toEqual([{ file: "src/new.ts", now: 1, allowed: 0 }]);
  });

  it("writes the baseline in order, a file a line, without the clean files, so two branches' changes to it merge", () => {
    const text = writeBaseline(new Map([["src/b.ts", 1], ["src/a.ts", 2], ["src/clean.ts", 0]]));
    expect(text).toBe("2 src/a.ts\n1 src/b.ts\n");
    expect([...readBaseline(text)]).toEqual([["src/a.ts", 2], ["src/b.ts", 1]]);
  });
});
