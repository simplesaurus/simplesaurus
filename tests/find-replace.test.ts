import { describe, expect, it } from "vitest";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { fuzzyMatches, matchText, matchesToMark, replacementFor } from "../src/find-replace";

const plain = { caseSensitive: false, wholeWord: false, regex: false, fuzzy: false };
const hits = (text: string, q: string, o = {}) => matchText(text, q, { ...plain, ...o }).map((m) => text.slice(m.from, m.to));

describe("find", () => {
  it("finds text, with case, whole words and curly quotes", () => {
    expect(hits("Cache the cache; caches cached.", "cache")).toEqual(["Cache", "cache", "cache", "cache"]);
    expect(hits("Cache the cache; caches cached.", "cache", { caseSensitive: true })).toEqual(["cache", "cache", "cache"]);
    expect(hits("Cache the cache; caches cached.", "cache", { wholeWord: true })).toEqual(["Cache", "cache"]);
    expect(hits("It’s the user’s “choice” — really", `user's "choice" - really`)).toEqual(["user’s “choice” — really"]);
  });

  it("finds by regular expression, and replaces with its groups", () => {
    const m = matchText("Version 2.5 and version 3.10", "version (\\d+)\\.(\\d+)", { ...plain, regex: true });
    expect(m.map((x) => x.groups![0])).toEqual(["Version 2.5", "version 3.10"]);
    expect(replacementFor(m[1], "v$1-$2 ($&)", { ...plain, regex: true })).toBe("v3-10 (version 3.10)");
    expect(hits("abc", "(", { regex: true })).toEqual([]);
  });

  it("never matches across a citation", () => {
    expect(hits("fast￼ slow", "fast￼", { regex: true })).toEqual([]);
    expect(hits("fast￼ slow", "fast. slow", { regex: true })).toEqual([]);
  });

  it("fuzzy: finds words despite typos, accents and case", () => {
    expect(hits("We will receive the parcel at the café tomorrow.", "recieve", { fuzzy: true })).toEqual(["receive"]);
    expect(hits("We will receive the parcel at the café tomorrow.", "cafe", { fuzzy: true })).toEqual(["café"]);
    expect(hits("Anonymisation and anonymization are the same.", "anonymisation", { fuzzy: true })).toEqual(["Anonymisation", "anonymization"]);
    expect(hits("The definately wrong spelling.", "definitely", { fuzzy: true })).toEqual(["definately"]);
    // Short words have to match exactly: three letters with a typo match everything.
    expect(hits("cat cut cot", "cat", { fuzzy: true })).toEqual(["cat"]);
    expect(hits("Nothing like it here.", "elephant", { fuzzy: true })).toEqual([]);
  });

  it("fuzzy matching itself picks the closest of overlapping matches", () => {
    expect(fuzzyMatches("xx receive yy", "recieve", 2)).toEqual([[3, 10]]);
  });
});

describe("which matches are marked", () => {
  // Three blocks of ten places each, and a match in each (two in the last).
  const doc = { forEach: (f: (node: { nodeSize: number }, pos: number, i: number) => void) => [0, 10, 20].forEach((pos, i) => f({ nodeSize: 10 }, pos, i)) } as unknown as PMNode;
  const all = [{ from: 2, to: 4 }, { from: 12, to: 14 }, { from: 21, to: 22 }, { from: 25, to: 27 }];

  it("marks every match while every block is drawn", () => {
    expect(matchesToMark(doc, all, 0, null)).toEqual([0, 1, 2, 3]);
  });

  it("marks only the matches in blocks that are drawn, and the current one wherever it is", () => {
    expect(matchesToMark(doc, all, 0, (i) => i === 1)).toEqual([0, 1]);
    expect(matchesToMark(doc, all, 3, (i) => i === 1)).toEqual([1, 3]);
    expect(matchesToMark(doc, all, 1, (i) => i === 2)).toEqual([1, 2, 3]);
    expect(matchesToMark(doc, [], 0, () => true)).toEqual([]);
  });
});
