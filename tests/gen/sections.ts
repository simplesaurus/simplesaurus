// Generated documents with a title and several headed sections, for laws
// about the command's document operations (cli/core.ts): each is made with
// its parts known (which section holds which blocks, which sources are
// listed, which hidden blocks end the file), so a law can say exactly what
// the text should be after an operation.
import fc from "fast-check";
import { plainDoc } from "./markdown";

export interface Section {
  level: number;
  name: string;
  blocks: string[];
}

export interface Parts {
  title: string;
  /** The blocks between the title and the first section. */
  intro: string[];
  sections: Section[];
  /** The list of sources at the end, a line each. */
  refs: string[];
  /** The hidden blocks that end the file. */
  hidden: string[];
}

export interface Sectioned extends Parts {
  /** The file's text. */
  text: string;
}

const KEYS = ["redis", "smith-2024"];
const refFor = (key: string) => `[^${key}]: A source, <https://example.com/${key}>`;

/** The part of a document before its list of sources and hidden blocks. */
export function mainOf(p: Parts): string {
  const out = [`# ${p.title}`, ...p.intro];
  for (const s of p.sections) out.push(`${"#".repeat(s.level)} ${s.name}`, ...s.blocks);
  return out.join("\n\n");
}

/** The sources cited in `main`, in the order they are first cited (the
 *  order the command keeps the list in). */
export function citedIn(main: string): string[] {
  const at = (k: string) => main.indexOf(`[^${k}]`);
  return KEYS.filter((k) => at(k) >= 0).sort((a, b) => at(a) - at(b));
}

/** The file's text for these parts. */
export const textOf = (p: Parts): string => [mainOf(p), ...p.refs, ...p.hidden].join("\n\n") + "\n";

/** Text that looks like a heading where none is read: in a code block and
 *  in a comment. */
const decoy = fc.constantFrom("```md\n## Plan\n\n# Not a heading\n```", "<!--\n## Plan\n-->", "~~~\n### Costs\n~~~");

/** Blocks of body text (tests/gen/markdown.ts makes them), without
 *  headings and without a list of sources. */
export const bodyBlocks = (max = 4): fc.Arbitrary<string[]> =>
  fc.tuple(plainDoc, fc.oneof({ weight: 4, arbitrary: fc.constant(null) }, { weight: 1, arbitrary: decoy })).map(([md, extra]) => {
    const blocks = md
      .trimEnd()
      .split("\n\n")
      .filter((b) => !/^#{1,6} /.test(b) && !/^\[\^[^\]]+\]:/.test(b))
      .slice(0, max);
    return extra ? [...blocks, extra] : blocks;
  });

const NAMES = ["Background", "Plan", "Plan B", "Risks", "Open questions", "Costs", "Next steps", "Results 2024", "Résumé", "risks and costs"];
/** A heading no generated document has. */
export const NEW_NAMES = ["Appendix", "Decision", "plan c", "Summary 2025"];

const HIDDEN = [
  "<!-- simplesaurus:layout a4 -->",
  "<!-- simplesaurus:not-claims\nk3j9a 1x0p2\n-->",
  "<!-- simplesaurus:attachments\n.attachments/brief-3f9a1c2e.pdf | Assignment brief | brief\n-->",
  "<!-- simplesaurus:sync off -->",
];

/** A document: a title, perhaps some text, one to five sections at two
 *  levels, its cited sources listed at the end, and perhaps hidden blocks. */
export const sectioned: fc.Arbitrary<Sectioned> = fc
  .record({
    title: fc.constantFrom("Report", "Cache plan", "Notes 2024"),
    intro: fc.oneof(fc.constant<string[]>([]), bodyBlocks(2)),
    names: fc.shuffledSubarray(NAMES, { minLength: 1, maxLength: 5 }),
    levels: fc.array(fc.constantFrom(2, 2, 3), { minLength: 5, maxLength: 5 }),
    bodies: fc.array(bodyBlocks(), { minLength: 5, maxLength: 5 }),
    hidden: fc.subarray(HIDDEN),
    /** A source listed though nothing cites it: it keeps its place, last. */
    spare: fc.boolean(),
  })
  .map(({ title, intro, names, levels, bodies, hidden, spare }) => {
    const sections = names.map((name, i) => ({ level: i === 0 ? 2 : (levels[i] ?? 2), name, blocks: bodies[i] ?? [] }));
    const parts: Parts = { title, intro, sections, refs: [], hidden };
    const cited = citedIn(mainOf(parts));
    parts.refs = [...cited, ...(spare ? KEYS.filter((k) => !cited.includes(k)) : [])].map(refFor);
    return { ...parts, text: textOf(parts) };
  });

/** The sections from the `k`-th to the end of its extent: itself and the
 *  ones under it (those after it at a lower level, up to the next at its
 *  own level or above). Returns the index after the last. */
export function extentEnd(sections: Section[], k: number): number {
  const at = sections[k];
  if (!at) return k;
  let end = k + 1;
  while (end < sections.length && (sections[end]?.level ?? 0) > at.level) end++;
  return end;
}

/** A stretch of `md` that is in it once only, starting at about `from` (a
 *  share of the way through `upTo`), or null where there is none. */
export function phraseAt(md: string, upTo: number, from: number, length: number): { at: number; text: string } | null {
  const start = Math.floor((from / 1000) * upTo);
  for (let end = start + length; end <= Math.min(upTo, start + length + 30); end++) {
    const text = md.slice(start, end);
    if (md.indexOf(text) === start && md.indexOf(text, start + 1) < 0) return { at: start, text };
  }
  return null;
}
