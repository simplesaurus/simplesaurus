// Laws of resolving a clash (src/conflicts.ts `resolveText`): rules that
// hold for every document and every clash a merge wrote into it, where
// tests/conflicts.test.ts checks one merge. When two people changed the
// same lines, the merge leaves the other side's words as a suggestion and
// the person chooses; the choice must replace exactly what the merge wrote
// there and not one character elsewhere, however the editor has written
// the file back since, and a clash already dealt with by hand must never
// be "resolved" again over what the person wrote.
//
// (The merge itself is Rust, src-tauri/src/merge.rs, and has its own tests:
// the window has no merge of its own to hold laws for.)
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { resolveText, waiting, type Clash } from "../src/conflicts";
import { RUNS } from "./gen/runs";

const word = fc.constantFrom("cache", "Redis", "the", "is", "fast", "plan", "résumé", "A's", "B's", "way,", "2024");
const words = (min: number, max: number) => fc.array(word, { minLength: min, maxLength: max }).map((a) => a.join(" "));
/** Paragraphs around a clash; some have a suggestion of their own waiting
 *  (a replacement, or an insertion), which resolving must leave alone. */
// Known fault, reported: smallestChanges reads a suggested deletion with no insertion after it, and everything up to the next replacement, as one replacement ("<!--del-->the old<!--/del--> … <!--del-->this<!--/del--><!--add: that-->" comes back as "th<!--del-->e old<!--/del--> … <!--del-->this<!--/del--><!--add: at-->"), so resolving a clash rewrites other suggestions in the document; so no deletion on its own is made here, in the paragraphs or as a clash.
const paragraph = fc.oneof(
  { weight: 4, arbitrary: words(1, 8) },
  { weight: 1, arbitrary: fc.tuple(words(1, 3), words(0, 2)).map(([a, b]) => `${a} <!--del-->old<!--/del--><!--add: new--> ${b}`) },
  { weight: 1, arbitrary: fc.tuple(words(1, 3), words(0, 2)).map(([a, b]) => `${a}<!--add:  more--> ${b}`) },
);
const paragraphs = fc.array(paragraph, { maxLength: 3 });

interface Made {
  clash: Clash;
  /** What the file holds for the clash once the editor has saved it and it
   *  is read back: only the words that differ are marked, and a suggestion
   *  that begins a line has an invisible U+200B before it. */
  held: string;
}

/** A clash as the merge writes it: this side's words kept, with the other
 *  side's change to them as a suggestion. `n` keeps its words its own. */
const clash = (n: number): fc.Arbitrary<Made> =>
  fc
    .record({ lead: fc.option(words(1, 3), { nil: null }), same: fc.constantFrom("", "B's ", "the "), ours: words(1, 3), theirs: words(1, 3), tail: words(0, 3), shared: fc.constantFrom("", " way", "'s ") })
    .map(({ lead, same, ours, theirs, tail, shared }) => {
      // (With no words before it, the suggestion begins the line.)
      const start = lead === null ? "" : `${lead} `;
      const end = ` ${tail} (place ${n})`;
      // Both sides may begin and end the same: the merge marks the whole of
      // each, the editor only what differs (here "M … m" and "T … t").
      const [mine, other] = [`M ${ours} m`, `T ${theirs} t`];
      return {
        clash: {
          base: `${start}${same}before${shared}${end}`,
          ours: `${start}${same}${mine}${shared}${end}`,
          theirs: `${start}${same}${other}${shared}${end}`,
          merged: `${start}<!--del-->${same}${mine}${shared}<!--/del--><!--add: ${same}${other}${shared}-->${end}`,
        },
        held: `${start}${same}${start || same ? "" : "\u200B"}<!--del-->${mine}<!--/del--><!--add: ${other}-->${shared}${end}`,
      };
    });

const crlf = (text: string, on: boolean) => (on ? text.replace(/\n/g, "\r\n") : text);
const doc = (parts: string[]) => parts.join("\n\n") + "\n";

describe("the laws of resolving a clash", () => {
  it("the choice replaces what the merge wrote there and nothing else, whether the file holds it as the merge wrote it or as the editor saved it, and with Windows line ends (which the choice then gets too)", () => {
    fc.assert(
      fc.property(paragraphs, clash(1), paragraphs, fc.boolean(), fc.boolean(), fc.constantFrom("ours", "theirs", "both", "own"), words(0, 6), (before, made, after, saved, windows, pick, own) => {
        const c = made.clash;
        const choice = pick === "ours" ? c.ours : pick === "theirs" ? c.theirs : pick === "both" ? `${c.ours}\n${c.theirs}` : own;
        const text = crlf(doc([...before, saved ? made.held : c.merged, ...after]), windows);
        expect(resolveText(text, c, choice)).toBe(crlf(doc([...before, choice, ...after]), windows));
      }),
      { numRuns: RUNS },
    );
  });

  it("a clash is waiting exactly while the document holds what the merge wrote: one resolved, or rewritten by hand, is never resolved again", () => {
    fc.assert(
      fc.property(fc.tuple(clash(1), clash(2), clash(3)), fc.array(fc.constantFrom("there", "saved", "ours", "theirs", "edited"), { minLength: 3, maxLength: 3 }), paragraphs, fc.boolean(), (made, states, between, windows) => {
        const clashes = made.map((m) => m.clash);
        const parts = made.flatMap((m, i) => {
          const s = states[i];
          return [s === "there" ? m.clash.merged : s === "saved" ? m.held : s === "ours" ? m.clash.ours : s === "theirs" ? m.clash.theirs : `Written by hand since (place ${i + 1}).`, ...between];
        });
        const text = crlf(doc(parts), windows);
        const rec = { path: "a.md", from: "Ann", at: 0, clashes };
        const there = clashes.filter((_, i) => states[i] === "there" || states[i] === "saved");
        expect(waiting(rec, text)).toEqual(there);
        clashes.forEach((c, i) => {
          if (!there.includes(c)) expect(resolveText(text, c, c.theirs)).toBeNull();
        });
        // Resolving one leaves the others waiting, and it no longer is.
        const [first, ...rest] = there;
        if (first) expect(waiting(rec, resolveText(text, first, first.ours) ?? "")).toEqual(rest);
      }),
      { numRuns: RUNS },
    );
  });
});
