// Generated pieces of a document's file, for laws about the file format
// (src/format/): hidden blocks of every kind, front matter, and documents
// long enough to be opened in pieces. With tests/gen/markdown.ts, which
// makes the visible text.
import fc from "fast-check";
import { LAYOUTS, META_KINDS, writeMeta, type MetaKind } from "../../src/format/meta";
import { plainDoc, sharpDoc } from "./markdown";

const hex8 = fc.stringMatching(/^[0-9a-f]{8}$/);
const word = fc.constantFrom("cache", "Redis", "plan", "résumé", "日本語", "🔥", "x1", "a|b", "2024", "the");

/** A line of a hidden block's body: words, and what could be taken for
 *  the end of the comment or for the way that is written ("-&#45;>"). */
export const bodyLine: fc.Arbitrary<string> = fc
  .array(fc.oneof({ weight: 5, arbitrary: word }, { weight: 2, arbitrary: fc.constantFrom("-->", "--", "->", ">", "-", "&", "&amp;", "&#45;", "&amp;#45;", "&amp;amp;", "-&#45;>", "<!--", "A -> B: go", "  indented", "\tkid", "", "#", "|", "https://example.com/a?b=1&c=2") }), { maxLength: 5 })
  .map((a) => a.join(" "));

/** A body of a hidden block: lines, some blank. */
export const body: fc.Arbitrary<string> = fc.array(bodyLine, { maxLength: 5 }).map((a) => a.join("\n"));
/** The body a block of `kind` may have: a figure's details are one line. */
export const bodyOf = (kind: MetaKind): fc.Arbitrary<string> => (kind === "figure" ? fc.constant("") : body);

/** The words after each kind on a block's first line, as the app writes
 *  them. A figure's details are a block only with its name and key. */
export function headOf(kind: MetaKind): fc.Arbitrary<string> {
  switch (kind) {
    case "diagram":
      return fc.tuple(fc.constantFrom("flow", "state", "sequence", "tree"), hex8, fc.nat({ max: 30 })).map(([k, h, r]) => `${k} ${h} r${r}`);
    case "layout":
      return fc.constantFrom(...LAYOUTS.map((l) => l.id));
    case "properties":
      return fc.nat({ max: 3 }).map(String);
    case "figure":
      return fc.tuple(fc.constantFrom("fig-latency", "fig-x", "fig-cache-flow-2"), hex8, fc.constantFrom("", " diagram", " source=valkey adapted")).map(([id, h, rest]) => `${id} ${h}${rest}`);
    case "export":
      return fc.constantFrom("simplesaurus", "report", "latex");
    case "sync":
      return fc.constant("off");
    default:
      return fc.constantFrom("", "", "v2", "a4 wide");
  }
}

export interface Block {
  kind: MetaKind;
  head: string;
  body: string;
  /** As it is in the file. */
  text: string;
}

/** A hidden block of one of `kinds` (all of them, if none are given). */
export function hiddenBlock(kinds: readonly MetaKind[] = META_KINDS): fc.Arbitrary<Block> {
  return fc.constantFrom(...kinds).chain((kind) => fc.tuple(headOf(kind), bodyOf(kind)).map(([head, b]) => ({ kind, head, body: b, text: writeMeta(kind, head, b) })));
}

/** The kinds a save only moves to the end: not the properties (which go
 *  back to the top as front matter) nor a figure's details (which are put
 *  in the figures' order, figures.ts). */
// (A figure's line, and a numbered table's, equation's or theorem's, is
// tied to what it describes: a save drops one whose thing is gone, so a
// loose one isn't simply moved.)
const TIED: readonly MetaKind[] = ["figure", "table", "equation", "theorem"];
export const MOVED_KINDS = META_KINDS.filter((k) => k !== "properties" && !TIED.includes(k));

/** YAML front matter as Obsidian writes it: from "---" to "---". */
export const frontMatter: fc.Arbitrary<string> = fc
  .array(fc.oneof(fc.tuple(fc.constantFrom("title", "tags", "aliases", "date", "cssclasses"), fc.array(word, { maxLength: 3 })).map(([k, v]) => `${k}: ${v.join(" ")}`.trimEnd()), fc.constantFrom("  - draft", "  - 日本語", "# a comment", "note: a --> b", "")), { maxLength: 5 })
  // (The first line is a key or a comment: anything else after "---" is a horizontal line.)
  .map((ls) => ["---", ...(ls.length ? ["title: Plan"] : []), ...ls, "---"].join("\n"));

// ---------------------------------------------------------- long documents

/** Blocks that hold blank lines and lines like headings, which are still
 *  one block each: code, maths and comments. */
const wholeBlock = fc.constantFrom(
  "```md\n# not a heading\n\n## nor this\n\nA paragraph in code.\n```",
  "~~~\n```\n\n# in a fence of tildes\n~~~",
  "````text\n```\n\n# still code\n```\n````",
  "$$\nx = 1\n\n# not a heading either\n$$",
  "<!-- a comment\n\n# still the comment\n\nAnd a paragraph of it.\n-->",
  "- a list\n  # heading inside the list item",
  "   ```\n   indented fence\n\n   Still in it.\n   ```",
);

/** The end of a file: footnote and link definitions, and hidden blocks. */
const endBlock = fc.oneof(fc.constantFrom("[^a]: A source.", "[^smith-2024]: Smith (2024). *Title*. <https://example.com/x>", "[docs]: https://example.com/docs"), hiddenBlock(["layout", "attachments", "diagram", "ai"]).map((b) => b.text));

export interface LongDoc {
  md: string;
  /** Its top-level blocks, in order: `md` is these with a blank line between. */
  blocks: string[];
  /** How many of the last blocks are definitions and hidden blocks. */
  ending: number;
}

/** A document of `length` characters or more: generated documents and
 *  blocks that must stay whole, repeated until it is long enough, then
 *  the definitions and hidden blocks that end a file. */
export function longDoc(length: number): fc.Arbitrary<LongDoc> {
  // (A generated document's blocks have no blank lines in them.)
  const doc = fc.oneof(plainDoc, sharpDoc).map((d) => d.trimEnd().split("\n\n"));
  const some = fc.array(fc.oneof({ weight: 4, arbitrary: doc }, { weight: 3, arbitrary: wholeBlock.map((b) => [b]) }), { minLength: 2, maxLength: 6 });
  return fc.tuple(some, fc.array(endBlock, { maxLength: 3 }), fc.constantFrom("# Title", "Opening words.", "- a list first")).map(([docs, end, first]) => {
    const once = docs.flat();
    const blocks: string[] = [first];
    for (let size = first.length; size < length; ) {
      for (const b of once) blocks.push(b);
      size += once.reduce((n, b) => n + b.length + 2, 0);
    }
    // (The last block of the body is never one that could be taken for the end.)
    blocks.push("Closing words.", ...end);
    return { md: blocks.join("\n\n") + "\n", blocks, ending: end.length };
  });
}
