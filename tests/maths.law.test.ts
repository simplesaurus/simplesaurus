// Laws of the dollar rule for maths (src/format/maths.ts). `$x$` is maths
// and "$5 and $10" is two prices: Pandoc's rule tells them apart, and it is
// written twice here, once for the parser that reads a file (micromark)
// and once for the editor's text (mathSpans, and dollarsToEscape for what
// the writer must escape). The two must agree for every text: where they
// don't, a price becomes maths, or maths becomes text, each time a
// document is saved and opened. tests/maths.test.ts checks the lines
// someone thought of, in the editor; here fast-check makes the lines, and
// the parser alone reads them, with no editor.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parse, postprocess, preprocess } from "micromark";
import { dollarsToEscape, mathSpans, mathSyntax, mayHaveMaths } from "../src/format/maths";
import { RUNS } from "./gen/runs";

/** The maths the parser finds in a line of a file: each piece, dollars and all. */
function parsed(line: string): string[] {
  const events = postprocess(parse({ extensions: [mathSyntax()] }).document().write(preprocess()(line, undefined, true)));
  return events.flatMap(([at, token]) => (at === "enter" && token.type === "mathText" ? [line.slice(token.start.offset, token.end.offset)] : []));
}

/** A line of text with dollars in it every way they are written: maths,
 *  prices, dollars alone and in pairs, beside spaces, digits and letters. */
const piece = fc.oneof({ weight: 3, arbitrary: fc.constantFrom("$", "$", "$$", " ", " ") }, { weight: 4, arbitrary: fc.constantFrom("x", "5", "10", "a b", "x^2", "USD", "é", "日", "–", ".", ",", "(", ")", "=", "$x$", "$5", "$$x$$", " and ") });
const line = fc.array(piece, { maxLength: 10 }).map((a) => a.join("").trim());
/** The same, with what only the editor's text has: line breaks, and
 *  backslashes (in a file a backslash before a dollar is an escape). */
const run = fc.array(fc.oneof({ weight: 8, arbitrary: piece }, { weight: 1, arbitrary: fc.constantFrom("\n", "\\", "\\$", "\t") }), { maxLength: 12 }).map((a) => a.join(""));

describe("the laws of the dollar rule", () => {
  it("the maths found in a text is pieces of it, in order, none inside another: each from its opening dollars to its closing ones, one dollar each end or two for displayed maths; and with one, no space inside either dollar and no digit after the closing one", () => {
    fc.assert(
      fc.property(run, (s) => {
        let end = 0;
        for (const m of mathSpans(s)) {
          expect(m.from).toBeGreaterThanOrEqual(end);
          expect(m.to).toBeLessThanOrEqual(s.length);
          end = m.to;
          const n = /^\$+/.exec(s.slice(m.from))?.[0].length ?? 0;
          expect(n).toBeGreaterThan(0);
          expect(s.slice(m.from, m.to)).toBe("$".repeat(n) + m.tex + "$".repeat(n));
          expect(m.display).toBe(n > 1);
          expect(m.tex).not.toBe("");
          if (n === 1) {
            expect(m.tex).not.toMatch(/^\s/);
            // (After a backslash, a space is TeX's, not the end of a word.)
            if (!m.tex.includes("\\")) expect(m.tex).not.toMatch(/\s$/);
            expect(s.slice(m.to, m.to + 1)).not.toMatch(/[0-9]/);
          }
        }
        if (mathSpans(s).length) expect(mayHaveMaths(s)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });

  it("prices are never maths: text whose every dollar has a digit after it has none", () => {
    const price = fc.tuple(fc.constantFrom("", "", "USD", "US", "(", "~"), fc.constantFrom("5", "10", "0.99", "1,000", "20"), fc.constantFrom("", "", ",", ".", ")", "k", "/month")).map(([before, n, after]) => `${before}$${n}${after}`);
    const word = fc.constantFrom("It", "costs", "and", "to", "from", "x", "2024", "–", "-", "or");
    fc.assert(
      fc.property(fc.array(fc.oneof(price, word), { minLength: 1, maxLength: 8 }), fc.constantFrom(" ", " ", "–", "-", ", "), (words, between) => {
        const s = words.join(between);
        expect(mathSpans(s)).toEqual([]);
        expect(parsed(s)).toEqual([]);
      }),
      { numRuns: RUNS },
    );
  });

  it("the editor's rule and the parser's agree: the maths found in a line of text is the maths the parser finds in that line of a file", () => {
    fc.assert(
      fc.property(line, (s) => {
        expect(mathSpans(s).map((m) => s.slice(m.from, m.to))).toEqual(parsed(s));
      }),
      { numRuns: RUNS },
    );
  });

  it("with the dollars the writer is told to escape written as \\$, the parser finds in the file exactly the maths the editor showed: no price or loose dollar becomes maths on the way to the file and back", () => {
    fc.assert(
      fc.property(line, (s) => {
        const escape = dollarsToEscape(s, "", true);
        const maths = mathSpans(s);
        // Only dollars, each once, in order, and none of them part of maths.
        expect(escape).toEqual([...new Set(escape)].sort((a, b) => a - b));
        for (const i of escape) {
          expect(s[i]).toBe("$");
          expect(maths.some((m) => i >= m.from && i < m.to)).toBe(false);
        }
        const written = [...s].map((ch, i) => (escape.includes(i) ? `\\${ch}` : ch)).join("");
        expect(parsed(written)).toEqual(maths.map((m) => s.slice(m.from, m.to)));
      }),
      { numRuns: RUNS },
    );
  });
});
