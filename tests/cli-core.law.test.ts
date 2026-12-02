// Laws of the command's document operations (cli/core.ts): rules that hold
// for every document and every edit, where tests/cli.test.ts and
// tests/cli-edits.test.ts check the documents someone thought of. An agent
// edits a person's document through these, a section or a phrase at a time,
// so the rules are about what an edit must not touch: every other section
// is byte for byte as it was, no listed source is dropped, the hidden
// blocks stay whole at the end of the file, and text in code or in a
// comment is never taken for the document's words.
//
// The documents are made with their parts known (tests/gen/sections.ts), so
// each law says what the whole file should be after the edit, not only
// that the edit is in it.
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { appendBlock, citeAfter, createSection, entries, findPhrase, headings, normalise, outline, readSection, replaceAll, replaceMany, replaceText, setEntry, writeSection } from "../cli/core";
import { metaBlocks } from "../src/format/meta";
import { NEW_NAMES, bodyBlocks, citedIn, extentEnd, mainOf, phraseAt, sectioned, textOf, type Parts, type Section, type Sectioned } from "./gen/sections";
import { RUNS } from "./gen/runs";

// Each case makes a document of several sections and edits it more than
// once, so these try a quarter as many as the lighter laws.
const runs = Math.max(20, Math.round(RUNS / 4));

/** The list of sources as the command orders it for a new body: those
 *  cited, in the order they are first cited, then the rest as they were. */
function refsFor(p: Parts, main: string): string[] {
  const key = (ref: string) => /^\[\^([^\]]+)\]/.exec(ref)?.[1] ?? "";
  const cited = citedIn(main);
  const of = (k: string) => p.refs.filter((r) => key(r) === k);
  return [...cited.flatMap(of), ...p.refs.filter((r) => !cited.includes(key(r)))];
}

/** The file for a document whose sections are now `sections`. */
function withSections(d: Sectioned, sections: Section[]): string {
  const next: Parts = { ...d, sections };
  return textOf({ ...next, refs: refsFor(d, mainOf(next)) });
}

/** One section of a document: the `pick`-th, counting round. */
const nth = (d: Sectioned, pick: number) => pick % d.sections.length;
const at = (d: Sectioned, k: number): Section => d.sections[k] ?? { level: 2, name: "", blocks: [] };

const content = bodyBlocks(3).filter((b) => b.length > 0);
const pick = fc.nat({ max: 50 });

/** A phrase of the document's body that the command finds: not in code,
 *  not in a comment, there once. */
const phrased = fc
  .record({ d: sectioned, from: fc.nat({ max: 999 }), length: fc.integer({ min: 3, max: 24 }) })
  .map(({ d, from, length }) => ({ d, phrase: phraseAt(d.text, mainOf(d).length, from, length) }))
  .filter((x): x is { d: Sectioned; phrase: { at: number; text: string } } => x.phrase !== null && findPhrase(x.d.text, x.phrase.text) === x.phrase.at);

/** One that is within a line. */
const phrasedInLine = phrased.filter((x) => !x.phrase.text.includes("\n"));

/** A phrase that begins at the end of a code block's last line. */
const afterCode = (() => {
  const parts = { title: "Report", intro: [], sections: [{ level: 2, name: "Costs", blocks: ["```\ncache\n```"] }, { level: 2, name: "Risks", blocks: ["cache"] }], refs: [], hidden: [] };
  const text = textOf(parts);
  return { d: { ...parts, text }, phrase: { at: text.indexOf("\n\n## R"), text: "\n\n## R" } };
})();

/** Words no generated document has. */
const fresh = fc.constantFrom("Valkey", "ZINC 9", "a new wording, here", "Q", "[zinc](https://example.com/z)");

describe("the laws of reading a document's sections", () => {
  it("a generated document is already as the command writes it, so the laws below are about the edit alone", () => {
    fc.assert(
      fc.property(sectioned, (d) => {
        expect(normalise(d.text)).toBe(d.text);
      }),
      { numRuns: runs },
    );
  });

  it("the headings read, and the outline, are the headings written: their levels and words in order, and nothing in a code block or a comment", () => {
    fc.assert(
      fc.property(sectioned, (d) => {
        const written = [{ level: 1, text: d.title }, ...d.sections.map((s) => ({ level: s.level, text: s.name }))];
        expect(headings(d.text).map((h) => ({ level: h.level, text: h.text }))).toEqual(written);
        const lines = outline(d.text).split("\n");
        expect(lines.map((l) => l.replace(/ {2}\(\d+ words\)$/, ""))).toEqual(written.map((h) => `${"  ".repeat(h.level - 1)}${"#".repeat(h.level)} ${h.text}`));
        expect(lines.every((l) => / {2}\(\d+ words\)$/.test(l))).toBe(true);
      }),
      { numRuns: runs },
    );
  });

  it("reading a section gives its heading, its text and the sections under it, and nothing of the next", () => {
    fc.assert(
      fc.property(sectioned, pick, (d, n) => {
        const k = nth(d, n);
        const own = d.sections.slice(k, extentEnd(d.sections, k));
        expect(readSection(d.text, at(d, k).name)).toBe(own.flatMap((s) => [`${"#".repeat(s.level)} ${s.name}`, ...s.blocks]).join("\n\n") + "\n");
      }),
      { numRuns: runs },
    );
  });
});

describe("the laws of writing a section", () => {
  it("a section written is the section read back, and every other byte of the file is as it was: the other sections, the list of sources (nothing dropped) and the hidden blocks", () => {
    fc.assert(
      fc.property(sectioned, pick, content, fc.boolean(), (d, n, blocks, repeatHeading) => {
        const k = nth(d, n);
        const s = at(d, k);
        const heading = `${"#".repeat(s.level)} ${s.name}`;
        // Text that starts with the section's own heading is a common way
        // to write one: the heading isn't repeated.
        const text = (repeatHeading ? `${heading}\n\n` : "") + blocks.join("\n\n");
        const out = writeSection(d.text, s.name, text, "replace");
        expect(readSection(out, s.name)).toBe(`${heading}\n\n${blocks.join("\n\n")}\n`);
        const sections = [...d.sections.slice(0, k), { ...s, blocks }, ...d.sections.slice(extentEnd(d.sections, k))];
        expect(out).toBe(withSections(d, sections));
        expect(metaBlocks(out)).toEqual(d.hidden);
        expect([...entries(out)].sort()).toEqual([...entries(d.text)].sort());
      }),
      { numRuns: runs },
    );
  });

  it("text appended to a section goes at its end, after the sections under it, and changes nothing else", () => {
    fc.assert(
      fc.property(sectioned, pick, content, (d, n, blocks) => {
        const k = nth(d, n);
        const last = extentEnd(d.sections, k) - 1;
        const out = writeSection(d.text, at(d, k).name, blocks.join("\n\n"), "append");
        const sections = d.sections.map((s, i) => (i === last ? { ...s, blocks: [...s.blocks, ...blocks] } : s));
        expect(out).toBe(withSections(d, sections));
      }),
      { numRuns: runs },
    );
  });

  it("a new section goes after the section named (and those under it) at its level, or at the end of the body, and is read back as written", () => {
    fc.assert(
      fc.property(sectioned, pick, content, fc.constantFrom(...NEW_NAMES), fc.boolean(), (d, n, blocks, name, after) => {
        const k = nth(d, n);
        const out = after ? createSection(d.text, name, blocks.join("\n\n"), at(d, k).name) : createSection(d.text, name, blocks.join("\n\n"));
        const made = { level: after ? at(d, k).level : 2, name, blocks };
        const where = after ? extentEnd(d.sections, k) : d.sections.length;
        expect(out).toBe(withSections(d, [...d.sections.slice(0, where), made, ...d.sections.slice(where)]));
        expect(readSection(out, name).startsWith(`${"#".repeat(made.level)} ${name}\n\n${blocks.join("\n\n")}\n`)).toBe(true);
      }),
      { numRuns: runs },
    );
  });

  it("a section that can't be written is refused: one whose name is already a heading isn't made twice, and a name no heading has is written nowhere", () => {
    fc.assert(
      fc.property(sectioned, pick, content, fc.constantFrom(...NEW_NAMES), (d, n, blocks, missing) => {
        const taken = at(d, nth(d, n)).name;
        expect(() => createSection(d.text, taken.toUpperCase(), blocks.join("\n\n"))).toThrow(/already a section/);
        expect(() => writeSection(d.text, missing, blocks.join("\n\n"), "replace")).toThrow(/no heading/);
        expect(() => readSection(d.text, missing)).toThrow(/no heading/);
      }),
      { numRuns: runs },
    );
  });

  it("a block appended to the document goes after the body and before the list of sources and the hidden blocks, which stay as they were", () => {
    fc.assert(
      fc.property(sectioned, content, (d, blocks) => {
        const out = appendBlock(d.text, blocks.join("\n\n"));
        const last = d.sections.length - 1;
        expect(out).toBe(withSections(d, d.sections.map((s, i) => (i === last ? { ...s, blocks: [...s.blocks, ...blocks] } : s))));
      }),
      { numRuns: runs },
    );
  });
});

describe("the laws of replacing words", () => {
  it("a phrase replaced changes those characters only (hidden blocks and listed sources are as they were), and replacing the new words with the old gives the file back, or is refused, and never gives another file", () => {
    fc.assert(
      fc.property(phrased, fresh, ({ d, phrase }, next) => {
        const out = replaceText(d.text, phrase.text, next);
        expect(out).toBe(d.text.slice(0, phrase.at) + next + d.text.slice(phrase.at + phrase.text.length));
        expect(metaBlocks(out)).toEqual(d.hidden);
        expect([...entries(out)]).toEqual([...entries(d.text)]);
        // A phrase that takes in a line's end can leave the new words on a
        // code block's closing line, where they are no longer the
        // document's words: then the way back is refused.
        let back: string | null = null;
        try {
          back = replaceText(out, next, phrase.text);
        } catch (e) {
          expect(phrase.text).toContain("\n");
          expect(String(e)).toMatch(/Couldn't find/);
        }
        if (back !== null) expect(back).toBe(d.text);
      }),
      {
        numRuns: runs,
        // Cases that broke a law once, tried first for ever.
        examples: [
          // The new words went onto a code block's closing line, so the way
          // back wasn't found: the law now allows that refusal.
          [afterCode, "Valkey"],
        ],
      },
    );
  });

  /** A word put into a document a known number of times in its prose, and
   *  in places that aren't its prose. */
  const WORD = "QUARTZ";
  const planted = fc
    .record({
      d: sectioned,
      prose: fc.array(fc.constantFrom(`The ${WORD} store is fast.`, `- ${WORD} and more`, `> A quote about ${WORD}`, `**${WORD}** matters.`), { maxLength: 3 }),
      apart: fc.subarray([`Run \`${WORD} --fast\` now.`, "```\n" + WORD + "\n```", `<!-- ${WORD} -->`, "~~~text\nthe " + WORD + "\n~~~"]),
      where: fc.array(pick, { minLength: 7, maxLength: 7 }),
    })
    .map(({ d, prose, apart, where }) => {
      /** The document with each block put into a section, `word` in place of the planted one. */
      const made = (word: string) => {
        const sections = d.sections.map((s) => ({ ...s, blocks: [...s.blocks] }));
        [...prose.map((b) => b.replace(WORD, word)), ...apart].forEach((b, i) => {
          const s = sections[(where[i] ?? 0) % sections.length];
          s?.blocks.push(b);
        });
        return textOf({ ...d, sections });
      };
      return { text: made(WORD), times: prose.length, made };
    });

  it("a word is replaced where it is the document's prose and nowhere else: never in a code block, in code in a line, or in a comment; once is replaced, twice is refused unless every one is asked for, and none is refused", () => {
    fc.assert(
      fc.property(planted, fc.constantFrom("Valkey", `${WORD} two`, ""), ({ text, times, made }, next) => {
        if (times === 0) {
          expect(() => replaceText(text, WORD, next)).toThrow(/Couldn't find/);
          expect(() => replaceAll(text, WORD, next)).toThrow(/Couldn't find/);
          return;
        }
        expect(replaceAll(text, WORD, next)).toEqual({ md: made(next), count: times });
        if (times === 1) expect(replaceText(text, WORD, next)).toBe(made(next));
        else expect(() => replaceText(text, WORD, next)).toThrow(/more than once/);
      }),
      { numRuns: runs },
    );
  });

  it("several replacements at once are the same as one after another, and when one can't be made nothing is, and it is named", () => {
    fc.assert(
      fc.property(phrasedInLine, fresh, fc.constantFrom("Not in it at all", "ZZ"), ({ d, phrase }, next, missing) => {
        const first = { old: phrase.text, new: next };
        const second = { old: next, new: `${next} again` };
        expect(replaceMany(d.text, [first, second])).toEqual({ md: replaceText(replaceText(d.text, first.old, first.new), second.old, second.new), count: 2 });
        expect(() => replaceMany(d.text, [first, second, { old: missing, new: "x" }])).toThrow(/edit 3 of 3: Couldn't find[\s\S]*Nothing was changed\./);
        expect(() => replaceMany(d.text, [{ old: missing, new: "x", all: true }, first])).toThrow(/edit 1 of 2: Couldn't find[\s\S]*Nothing was changed\./);
      }),
      { numRuns: runs },
    );
  });
});

describe("the laws of citing", () => {
  it("a citation adds its marker and nothing else (taking the marker out gives the file back), within or just after the words named and never after their closing punctuation", () => {
    fc.assert(
      fc.property(phrased, fc.boolean(), ({ d, phrase }, narrative) => {
        const marker = "[^law-2026]" + (narrative ? "<!--cite: narrative-->" : "");
        const out = citeAfter(d.text, phrase.text, "law-2026", narrative);
        const p = out.indexOf(marker);
        expect(p).toBeGreaterThanOrEqual(phrase.at);
        expect(out.slice(0, p) + out.slice(p + marker.length)).toBe(d.text);
        const end = phrase.at + phrase.text.length;
        // Before the marker: the words. After it: only what closes them.
        if (p <= end) expect(d.text.slice(p, end)).toMatch(/^[.,;:!?]*$/);
        else expect(d.text.slice(end, p)).toMatch(/^(?:\[\^[^\]\s]+\](?:<!--cite: narrative-->)?)+$/);
      }),
      { numRuns: runs },
    );
  });

  it("a source added to the list is listed once with its text, every source already listed keeps its text, and the body and the hidden blocks are as they were", () => {
    fc.assert(
      fc.property(sectioned, fc.constantFrom("law-2026", "redis", "smith-2024", "a.b"), fc.constantFrom("Law, A. (2026). *Rules*. <https://example.com/law>", "Plain text"), (d, key, entry) => {
        const out = setEntry(d.text, key, entry);
        const before = entries(d.text);
        const after = entries(out);
        expect(after.get(key)).toBe(entry);
        expect([...after.keys()].sort()).toEqual([...new Set([...before.keys(), key])].sort());
        for (const [k, v] of before) if (k !== key) expect(after.get(k)).toBe(v);
        expect(metaBlocks(out)).toEqual(d.hidden);
        expect(out.startsWith(mainOf(d) + "\n")).toBe(true);
        expect(out.split(`[^${key}]:`).length).toBe(2);
      }),
      { numRuns: runs },
    );
  });
});
