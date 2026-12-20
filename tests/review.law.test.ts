// Laws of suggestions and notes (src/review/format.ts and file-form.ts, and
// the command's cli/review.ts and cli/core.ts): rules that hold for every
// document and every set of marks on it, where tests/review-file-form.test.ts
// and tests/cli-review.test.ts check the cases someone thought of.
//
// A suggestion is a promise that nothing has changed yet. So a document
// with marks on it reads, to every other program, exactly as it did before;
// rejecting a suggestion or resolving a note gives back the very text there
// was; accepting one is the same as making the change by hand, in whatever
// order they are dealt with; and writing the marks to the file as quotes
// and reading them back loses none of them.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { addNote, suggestEdit, suggestInsert } from "../cli/core";
import { resolveNote, reviewItems, settleSuggestion } from "../cli/review";
import { reviewIn, reviewOut, staleReviews, stripReviewQuotes } from "../src/review/file-form";
import { dec, enc, stripReview } from "../src/review/format";
import { direct, reviewed, type Mark, type Reviewed } from "./gen/review";
import { RUNS } from "./gen/runs";

// Each case makes a document, finds words for its marks and writes them
// more than once, so these try half as many as the lighter laws.
const runs = Math.max(20, Math.round(RUNS / 2));

/** The document with its marks put on, as the command puts them. */
function marked(r: Reviewed, lastFirst = false): string {
  let md = r.text;
  for (const m of lastFirst ? [...r.marks].reverse() : r.marks) {
    md = m.kind === "edit" ? suggestEdit(md, m.old, m.next) : m.kind === "insert" ? suggestInsert(md, m.old, m.next) : addNote(md, m.old, m.note);
  }
  return md;
}

/** The words a note is put on by the command. */
function notedWords(text: string, m: Mark): string {
  const md = addNote(text, m.old, m.note);
  return /<!--note:[\s\S]*?-->([\s\S]*?)<!--\/note-->/.exec(md)![1]!;
}

/** Marks on words within one line. */
const inLine = reviewed((_text, old) => !old.includes("\n"));

/** Text with the characters a comment can't hold, and the ones that stand
 *  for them. */
const awkward = fc.array(fc.constantFrom("-", "--", "&", "#45;", "&#45;", "amp;", "a", " ", ">", "<!--", "-->", "é", ";"), { maxLength: 8 }).map((a) => a.join(""));

describe("the laws of a mark's text in a comment", () => {
  it("text written into a comment is read back the same, and as written it can't end the comment early: no two hyphens together, none at the end, no line break", () => {
    fc.assert(
      fc.property(awkward, (s) => {
        const written = enc(s);
        expect(written).not.toContain("--");
        expect(written.endsWith("-")).toBe(false);
        expect(written).not.toContain("\n");
        expect(dec(written)).toBe(s);
      }),
      { numRuns: runs },
    );
  });
});

describe("the laws of suggestions and notes on a document", () => {
  it("a document with marks on it reads as it did before to anything that leaves the marks out, and the marks are listed in the order of their places, each as what it is", () => {
    fc.assert(
      fc.property(reviewed(), fc.boolean(), (r, lastFirst) => {
        const md = marked(r, lastFirst);
        // Whichever is put on first, the file is the same.
        expect(md).toBe(marked(r, !lastFirst));
        expect(stripReview(md)).toBe(r.text);
        const items = reviewItems(md);
        expect(items.map((i) => i.kind)).toEqual(r.marks.map((m) => (m.kind === "note" ? "note" : "suggestion")));
        r.marks.forEach((m, i) => {
          const it = items[i];
          // (On the words the command put it on: a note starting in a
          // heading's # or a list item's marker is on the line's words.)
          if (m.kind === "note") expect({ note: it?.note, on: it?.on }).toEqual({ note: m.note.trim(), on: notedWords(r.text, m) });
          if (m.kind === "insert") expect({ added: it?.added, deleted: it?.deleted }).toEqual({ added: m.next, deleted: "" });
        });
      }),
      { numRuns: runs },
    );
  });

  /** A bullet whose words are all taken out goes with them, so the text is
   *  compared without bullets that have nothing in them (and the empty line
   *  a list that went leaves); that none is left behind is asked by itself. */
  const BARE = /^[ \t]*(?:[-*+]|\d+[.)])(?:[ \t]+\[[ xX]\])?[ \t]*$/;
  const bare = (md: string) => md.split("\n").filter((l) => BARE.test(l)).length;
  const full = (md: string) => md.split("\n").filter((l) => !BARE.test(l)).join("\n").replace(/\n{3,}/g, "\n\n").trim();

  it("dealt with in any order: a suggestion rejected or a note resolved leaves the text there was, one accepted leaves the change made by hand (a bullet it empties gone), and each step changes nothing else", () => {
    fc.assert(
      fc.property(reviewed(), fc.array(fc.tuple(fc.nat({ max: 20 }), fc.boolean()), { minLength: 4, maxLength: 4 }), (r, choices) => {
        let md = marked(r);
        /** The marks still waiting, in the order of their places (the order they are numbered in). */
        const waiting = [...r.marks];
        const accepted: Mark[] = [];
        for (const [pick, accept] of choices) {
          if (!waiting.length) break;
          const n = pick % waiting.length;
          const [m] = waiting.splice(n, 1);
          if (!m) break;
          if (m.kind === "note") md = resolveNote(md, n + 1);
          else {
            md = settleSuggestion(md, n + 1, accept);
            if (accept) accepted.push(m);
          }
          // What a reader of the plain file sees: the changes accepted so far, and no other.
          const byHand = direct(r.text, accepted);
          if (bare(byHand) === bare(r.text)) expect(stripReview(md)).toBe(byHand);
          else expect(full(stripReview(md))).toBe(full(byHand));
          expect(reviewItems(md).length).toBe(waiting.length);
        }
        if (!waiting.length) {
          const byHand = direct(r.text, accepted);
          if (bare(byHand) === bare(r.text)) expect(md).toBe(byHand);
          else expect(full(md)).toBe(full(byHand));
          expect(bare(md)).toBeLessThanOrEqual(bare(r.text));
        }
      }),
      { numRuns: runs },
    );
  });

  it("a mark of the wrong kind or a number past the last is refused", () => {
    fc.assert(
      fc.property(reviewed(), (r) => {
        const md = marked(r);
        r.marks.forEach((m, i) => {
          if (m.kind === "note") expect(() => settleSuggestion(md, i + 1, true)).toThrow(/is a note/);
          else expect(() => resolveNote(md, i + 1)).toThrow(/is a suggestion/);
        });
        expect(() => resolveNote(md, r.marks.length + 1)).toThrow(/no item/);
        expect(() => settleSuggestion(md, 0, false)).toThrow(/no item/);
      }),
      { numRuns: runs },
    );
  });
});

describe("the laws of marks written to the file as quotes", () => {
  it("marks written to the file and read back are the marks there were, no quote is left that can't be placed, and written or read a second time the file is the same", () => {
    fc.assert(
      fc.property(inLine, (r) => {
        const md = marked(r);
        const file = reviewOut(md);
        expect(reviewIn(file)).toBe(md);
        expect(staleReviews(file)).toEqual([]);
        expect(reviewOut(reviewIn(file))).toBe(file);
        expect(reviewOut(file)).toBe(file);
      }),
      { numRuns: runs },
    );
  });

  it("the file with its quotes left out reads as the document did before any mark", () => {
    fc.assert(
      fc.property(inLine, (r) => {
        const file = reviewOut(marked(r));
        expect(stripReview(file)).toBe(r.text);
        // With every mark written as a quote, taking the quotes out is enough.
        if (!/<!--(?:add:|del-->|note:)/.test(file)) expect(stripReviewQuotes(file)).toBe(r.text);
      }),
      { numRuns: runs },
    );
  });

  it("a file with no marks is left exactly as it is, both ways", () => {
    fc.assert(
      fc.property(reviewed(), (r) => {
        expect(reviewOut(r.text)).toBe(r.text);
        expect(reviewIn(r.text)).toBe(r.text);
        expect(stripReview(r.text)).toBe(r.text);
        expect(reviewItems(r.text)).toEqual([]);
      }),
      { numRuns: runs },
    );
  });
});
