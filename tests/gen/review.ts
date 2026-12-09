// Generated suggestions and notes, for laws about review (src/review/,
// cli/review.ts): a document and a few marks to put on it, each on words
// that are in the document once, apart from one another.
import fc from "fast-check";
import { addNote, findPhrase, suggestEdit, suggestInsert } from "../../cli/core";
import { plainDoc } from "./markdown";
import { phraseAt, sectioned } from "./sections";

export interface Mark {
  /** A suggested change of `old` to `next`, a suggested insertion of
   *  `next` after `old`, or a note on `old`. */
  kind: "edit" | "insert" | "note";
  /** Where `old` is in the document. */
  at: number;
  old: string;
  next: string;
  note: string;
}

export interface Reviewed {
  /** The document before any mark. */
  text: string;
  /** The marks, in the order of their places. */
  marks: Mark[];
}

/** What a suggestion changes its words to: nothing, other words, the same
 *  with more after, before, or in the middle. Some hold the characters a
 *  comment can't (the file form writes them another way). */
function changed(old: string, how: number): string {
  const half = Math.floor(old.length / 2);
  const ways = ["", "Valkey 9", `${old} and more`, `Also ${old}`, `${old.slice(0, half)}ZX${old.slice(half + 1)}`, "fast -- but dear", `${old} -`, "a & b &#45; c"];
  return ways[how % ways.length] ?? "";
}

const want = fc.record({
  kind: fc.constantFrom<Mark["kind"]>("edit", "edit", "insert", "note"),
  from: fc.nat({ max: 999 }),
  length: fc.integer({ min: 1, max: 20 }),
  how: fc.nat({ max: 50 }),
  added: fc.constantFrom(" in memory", "X", " (see below)", " -- or not", ", so"),
  note: fc.constantFrom("Source?", "Too long -- cut it", "Why -", "a & b &#45; c", "Is this right?  Check it.", "--"),
});

/** How far apart `at` and the mark before it must be, so that each is a
 *  mark of its own (a deletion with an insertion straight after it is read
 *  as one replacement). */
const GAP = 2;

/**
 * A document with one to four marks. `within` says which words a mark may
 * be on, given the document and the words.
 */
export const reviewed = (within: (text: string, old: string, at: number) => boolean = () => true): fc.Arbitrary<Reviewed> =>
  fc
    .tuple(fc.oneof(sectioned.map((d) => d.text), plainDoc), fc.array(want, { minLength: 1, maxLength: 4 }))
    .map(([text, wants]) => {
      const marks: Mark[] = [];
      let free = 0;
      for (const w of [...wants].sort((a, b) => a.from - b.from)) {
        const phrase = phraseAt(text, text.length, w.from, w.length);
        // On the document's own words: found by the command where they are.
        // (Not words that end a line: the mark's end would begin the next
        // line, and a line that begins with a comment is no longer the
        // heading, list item or code block it was.)
        if (!phrase || phrase.at < free || phrase.text.endsWith("\n") || findPhrase(text, phrase.text) !== phrase.at || !within(text, phrase.text, phrase.at)) continue;
        const next = w.kind === "edit" ? changed(phrase.text, w.how) : w.kind === "insert" ? w.added : "";
        // Only marks the command takes: a suggestion that would change a
        // heading's #, a list item's marker or a quote's > is refused
        // (tests/review-markup.test.ts).
        if (!takes(text, w.kind, phrase.text, next, w.note)) continue;
        marks.push({ kind: w.kind, at: phrase.at, old: phrase.text, next, note: w.note });
        free = phrase.at + phrase.text.length + GAP;
      }
      return { text, marks };
    })
    .filter((r) => r.marks.length > 0);

function takes(text: string, kind: Mark["kind"], old: string, next: string, note: string): boolean {
  try {
    if (kind === "edit") suggestEdit(text, old, next);
    else if (kind === "insert") suggestInsert(text, old, next);
    else addNote(text, old, note);
    return true;
  } catch {
    return false;
  }
}

/** The document with these marks' changes made (a note changes nothing). */
export function direct(text: string, marks: Mark[]): string {
  let out = text;
  for (const m of [...marks].sort((a, b) => b.at - a.at)) {
    if (m.kind === "edit") out = out.slice(0, m.at) + m.next + out.slice(m.at + m.old.length);
    if (m.kind === "insert") out = out.slice(0, m.at + m.old.length) + m.next + out.slice(m.at + m.old.length);
  }
  return out;
}
