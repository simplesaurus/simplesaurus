// Laws of Markdown for where it's going (src/format/targets.ts) and of
// what a word is (src/format/words.ts). An export turns what a target
// can't show (a table in Discord, maths in Slack) into something it can.
// Whatever the document, an export for a target that reads everything
// must be the document itself; code must come through untouched, because
// a reader copies it; and what has been made ready for a target must not
// change when made ready again, or pasting an export back in and
// exporting it would spoil it. tests/targets.test.ts checks the documents
// someone thought of; here fast-check makes them (tests/gen/markdown.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { COMPAT_KEYS, TARGETS, forTarget } from "../src/format/targets";
import { wordsIn } from "../src/format/words";
import { frontMatter } from "./gen/format";
import { plainDoc, sharpDoc } from "./gen/markdown";
import { RUNS } from "./gen/runs";

/** Blocks with what some target can't show: maths, images, deep
 *  headings, tick boxes, a table, a footnote. */
const special = fc.constantFrom(
  "The area is $\\pi r^2$ and it costs $5 or $10.",
  "$$\nx = \\frac{1}{2}\n$$",
  "![A chart](https://example.com/a.png)",
  "![On this computer](images/a.png \"title\")",
  "#### A deep heading",
  "###### The deepest ######",
  "#### *",
  "#### ",
  "- [ ] to do\n- [x] done\n  1. [X] inside",
  "| Name | Speed | Notes |\n| --- | --- | --- |\n| **Redis** | fast | in memory |\n| Postgres | 2\\|3 | |",
  "A claim.[^a]\n\n[^a]: Smith (2024). *Title*.",
  "```latex\n$x$ ![not an image](a.png)\n- [ ] not a task\n#### not a heading\n```",
  "* * *",
);

/** A document: generated text with those blocks among its own, and
 *  sometimes front matter. */
const doc = fc.tuple(fc.oneof(plainDoc, sharpDoc), fc.array(fc.tuple(special, fc.nat({ max: 12 })), { maxLength: 4 }), fc.option(frontMatter, { nil: "" })).map(([text, placed, front]) => {
  const blocks = text.trimEnd().split("\n\n");
  for (const [b, at] of placed) blocks.splice(at % (blocks.length + 1), 0, b);
  return (front ? `${front}\n\n` : "") + blocks.join("\n\n") + "\n";
});

/** The fenced code in a document, fences and all. */
const code = (md: string): string[] => [...(md.match(/^```[^\n]*\n[\s\S]*?\n```$/gm) ?? [])];

describe("the laws of Markdown for a target", () => {
  it("for a target that reads everything the document is written as it is; for any target, code comes through as it was, and a document made ready once is not changed by making it ready again", () => {
    fc.assert(
      fc.property(doc, fc.constantFrom(...TARGETS), fc.boolean(), (md, target, authorDate) => {
        const c = target.compat;
        const once = forTarget(md, c, { authorDate });
        if (COMPAT_KEYS.every((k) => !c[k])) expect(once).toBe(md);
        const kept = code(once);
        expect(code(md).filter((block) => !kept.includes(block))).toEqual([]);
        expect(forTarget(once, c, { authorDate })).toBe(once);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the law of counting words", () => {
  it("the words of two pieces of text with a space between are the words of each: one rule, whatever is counted", () => {
    const text = fc.array(fc.constantFrom("don't", "well-known", "e.g.", "日本語", "résumé", "2024", "—", "│", "x1", "it’s", "(a)", "a.b.c", "-", "3.5"), { maxLength: 8 }).map((a) => a.join(" "));
    fc.assert(
      fc.property(text, text, fc.constantFrom(" ", "\n", " │ ", " — "), (a, b, between) => {
        expect(wordsIn(a + between + b)).toBe(wordsIn(a) + wordsIn(b));
      }),
      { numRuns: RUNS },
    );
  });
});
