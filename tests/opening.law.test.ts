// Laws of opening a long document in pieces (src/format/opening.ts): the
// editor is made with the start of the file, and the rest goes in a piece
// at a time. The pieces must make exactly the document the whole file
// would: a piece that ended inside a code block, a maths block or a
// comment would open as a different document, and a save would then write
// that over the file. tests/opening.test.ts checks the guide and one file
// someone wrote; here fast-check makes long documents
// (tests/gen/format.ts) of generated text and of blocks with blank lines
// and lines like headings inside them.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { SPLIT_FROM, splitForOpening } from "../src/format/opening";
import { longDoc } from "./gen/format";
import { plainDoc, sharpDoc } from "./gen/markdown";
import { RUNS } from "./gen/runs";

// A long document is twenty thousand characters, so these try fewer.
const fewer = Math.max(20, Math.round(RUNS / 5));

describe("the laws of opening a document in pieces", () => {
  it("a document shorter than the limit opens whole", () => {
    fc.assert(
      fc.property(fc.oneof(plainDoc, sharpDoc), (md) => {
        expect(md.length).toBeLessThan(SPLIT_FROM);
        expect(splitForOpening(md)).toEqual({ head: md, tail: "", rest: [] });
      }),
      { numRuns: RUNS },
    );
  });

  it("the pieces of a long document, in order with a blank line between, are the file exactly; each piece is whole blocks, so no code, maths or comment is cut; every piece after the first starts with a heading or a plain paragraph; and the definitions and hidden blocks that end the file come with the first piece", () => {
    fc.assert(
      fc.property(longDoc(SPLIT_FROM), ({ md, blocks, ending }) => {
        const { head, tail, rest } = splitForOpening(md);
        // A definition in the body, not at the end with the rest: opened
        // whole (a reference to it from another piece would be read as text).
        if (blocks.slice(0, blocks.length - ending).some((b) => /^ {0,3}\[\^?[^\]\n]+\]:/.test(b))) {
          expect({ head, tail, rest }).toEqual({ head: md, tail: "", rest: [] });
          return;
        }
        expect(rest.length).toBeGreaterThan(0);
        // The first piece is the start of the file, then the end of it.
        expect(tail).toBe(blocks.slice(blocks.length - ending).join("\n\n"));
        const after = tail ? `\n\n${tail}\n` : "\n";
        expect(head.endsWith(after)).toBe(true);
        const pieces = [head.slice(0, -after.length), ...rest];
        expect([...pieces, ...(tail ? [tail] : [])].join("\n\n") + "\n").toBe(md);
        // Each piece is the next blocks of the document, none cut.
        let next = 0;
        for (const piece of pieces) {
          const from = next;
          for (let size = -2; size < piece.length && next < blocks.length; next++) size += (blocks[next] ?? "").length + 2;
          expect(piece).toBe(blocks.slice(from, next).join("\n\n"));
        }
        expect(next).toBe(blocks.length - ending);
        for (const piece of rest) expect(piece).toMatch(/^(?:#{1,6}(?:\s|$)|\p{L})/u);
      }),
      { numRuns: fewer },
    );
  });
});
