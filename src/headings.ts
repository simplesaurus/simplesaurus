// Numbered headings, references to sections, and a contents list. Shared
// by the app and the `simplesaurus` command; no editor code here.
//
// Nothing is stored. A document numbers its headings when the first one
// below its title starts with the number 1 ("## 1 Introduction", or
// "## 1. Introduction") and another has a number too: then every heading
// below the title has its number written into it, by its level (1, 1.1,
// 1.2, 2), and kept right on save. One numbered heading alone is only a
// suggestion: the editor underlines it and offers to number the rest.
// The title is never numbered: it names the file.
//
// A reference to a section is an ordinary link to its heading, as GitHub
// names it: "[Section 2.1](#21-goals)" in a numbered document, and the
// heading's words, "[Goals](#goals)", in one that isn't. A change of
// number changes the heading's name, so every link to it in the document
// is rewritten with it. An author (or agent) writes [[sec:Goals]].
//
// A contents list is an ordinary list of links to the headings, rebuilt on
// save:
//
//   ## Contents
//
//   - [1 Introduction](#1-introduction)
//     - [1.1 Goals](#11-goals)
//
// Nothing marks it: it is known by what it is (`isContentsList`): a list
// whose every item is a link to a heading, under a heading that reads
// "Contents", or naming the document's headings in order. Only a depth
// other than three levels is stored, on a comment line above the list:
// `<!-- simplesaurus:contents 2 -->`. (Until 0.2.1 a line without a depth,
// `<!-- simplesaurus:contents -->`, marked every list: it is still read,
// and taken out by the next save.)

import { codeSpans, mapProse } from "./format/prose";

/** A heading's number at its start: "2.1 Goals", "2.1. Goals". */
// (Up to three digits a part: "2026 in review" starts with a year.)
const NUMBER = /^(\d{1,3}(?:\.\d{1,3})*)(\.?)\s+(?=\S)/;
/** A reference to a section by its number. */
const SECTION_TEXT = /^Section\s+(?:\d+(?:\.\d+)*|\?)$/;
/** The line above a contents list that says how deep it goes (and, before
 *  0.2.1, the line that marked every contents list, with no depth). */
export const CONTENTS_RE = /^<!--\s*simplesaurus:contents(?:\s+([1-5]))?\s*-->[ \t]*$/m;
/** That line for a depth; none for the default, which is not stored. */
export const contentsMark = (depth: number): string | null => (depth === DEFAULT_DEPTH ? null : `<!-- simplesaurus:contents ${depth} -->`);
/** A heading over a contents list (and one that is offered a list). */
export const CONTENTS_HEADING = /^(?:table of )?contents$/i;
export const SECTION_PLACEHOLDER = /\[\[sec:\s*([^\]\n]+?)\s*\]\]/g;
export const DEFAULT_DEPTH = 3;

// ------------------------------------------------- what a contents list is
// One rule, asked of a list in a file (`findContents`) and of one in the
// editor (headings-plugin.ts), each of which reads its own list into items.

/** An item of a list that may be a contents list: a link to a heading. */
export interface ListedHeading {
  /** The link's words. */
  text: string;
  /** The heading's name it links to (no "#"). */
  slug: string;
}

/** Is a list a contents list? `items`: its items, when every one of them
 *  is nothing but a link to a heading (null otherwise). Under a heading
 *  that reads "Contents" that is enough. Anywhere else it must also name
 *  the document's headings: two or more items whose words are headings'
 *  words (`headings`: each heading's text), in the headings' order, with
 *  at most one that isn't (a heading renamed a moment ago, whose item
 *  hasn't followed yet). */
export function isContentsList(items: ListedHeading[] | null, underContentsHeading: boolean, headings: string[]): boolean {
  if (!items?.length) return false;
  if (underContentsHeading) return true;
  if (items.length < 2) return false;
  const words = headings.map((h) => plainHeading(bare(h)).toLowerCase());
  let at = -1;
  let strangers = 0;
  for (const it of items) {
    const i = words.indexOf(plainHeading(bare(it.text)).toLowerCase(), at + 1);
    if (i < 0) strangers++;
    else at = i;
  }
  return strangers <= 1;
}

/** A heading's words without its number. */
export const bare = (text: string): string => text.replace(NUMBER, "");
/** The number a heading's text starts with, if any. */
export const numberOf = (text: string): string | null => NUMBER.exec(text)?.[1] ?? null;

/** A heading's Markdown as a reader sees it: no emphasis marks, code
 *  ticks, link targets, images, comments or tags. */
export function plainHeading(md: string): string {
  return md
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[\^[^\]\s]+\]/g, "")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/(\*\*|__|\*|_|~~|`)/g, "")
    .trim();
}

/** The names GitHub gives headings to link to (github-slugger's rule):
 *  lower case, everything but letters, digits, spaces, hyphens and
 *  underscores dropped, spaces to hyphens; a repeat gets -1, -2, … */
export function slugs(texts: string[]): string[] {
  const seen = new Map<string, number>();
  return texts.map((t) => {
    const base = t.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "").replace(/ /g, "-");
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    const slug = n ? `${base}-${n}` : base;
    if (n) seen.set(slug, 1);
    return slug;
  });
}

/** Does a document number its headings? Asked of the first heading below
 *  the title: it starts with 1. */
export const isNumbered = (firstBelowTitle: string | undefined): boolean => !!firstBelowTitle && numberOf(firstBelowTitle) === "1";

/** Which heading says so, among those below the title (-1: none does):
 *  the first, when it starts with 1 and another heading has a number too.
 *  One numbered heading alone ("1 thing I learned") numbers nothing: the
 *  editor offers to number the rest (headings-plugin.ts). (And not the
 *  second: plenty of documents have a preface with no number before
 *  "1. Overview".) */
export const saysNumbered = (texts: string[]): number => (isNumbered(texts[0]) && texts.slice(1).some((t) => numberOf(t) !== null) ? 0 : -1);

/** A heading was just put above the first of a numbered document: the
 *  first has no number and the second is still 1. The editor, which knows
 *  the document was numbered a moment ago, numbers the new one too. */
export const pushedDown = (texts: string[]): boolean => texts.length > 1 && numberOf(texts[0]) === null && isNumbered(texts[1]);

export interface Outline {
  /** Each heading's text as it should be written (numbered or not). */
  texts: string[];
  /** Each heading's number ("2.1"), or null. */
  numbers: (string | null)[];
  /** Each heading's link name. */
  slugs: string[];
}

/** A file's contents list. */
export interface ContentsInFile {
  /** Where it starts: its depth line (or old marker) if it has one, else the list. */
  from: number;
  /** Where its list starts and ends (the same place when it has no list yet). */
  listFrom: number;
  to: number;
  /** How many levels of headings it lists. */
  depth: number;
  /** The heading it is right under (-1: none), which it doesn't list. */
  own: number;
}

/** One line of a list: a bullet and its words. */
const LIST_LINE = /^[ \t]*[-*+][ \t]+(.*)$/;
/** A list item that is nothing but a link to a heading. */
const HEADING_LINK = /^\[((?:[^\]\\\n]|\\.)*)\]\(#([^)\s]+)\)[ \t]*$/;

/** A file's contents list, if it has one (`isContentsList`): the first. */
export function findContents(md: string, hs: HeadingInFile[] = headingsIn(md)): ContentsInFile | null {
  const code = md.includes("`") || md.includes("~~~") ? codeSpans(md) : [];
  const inCode = (at: number) => code.some(([from, to]) => at >= from && at < to);
  const ownOf = (at: number) => hs.findLastIndex((h) => h.end < at && !md.slice(h.end, at).trim());
  /** The run of list lines starting at `at`, read as links to headings. */
  const listAt = (at: number): { to: number; items: ListedHeading[] | null } => {
    let to = at;
    let items: ListedHeading[] | null = [];
    while (to < md.length) {
      const end = md.indexOf("\n", to);
      const line = md.slice(to, end < 0 ? md.length : end);
      const item = LIST_LINE.exec(line);
      if (!item) break;
      const link = HEADING_LINK.exec(item[1] ?? "");
      if (link && items) items.push({ text: (link[1] ?? "").replace(/\\([[\]])/g, "$1"), slug: decodeURIComponentSafe(link[2] ?? "") });
      else items = null;
      to = end < 0 ? md.length : end + 1;
    }
    return { to, items };
  };
  // A depth line (or the old marker): the list after it is the contents list.
  const m = CONTENTS_RE.exec(md);
  if (m && !inCode(m.index)) {
    const afterMark = m.index + m[0].length;
    const listFrom = afterMark + /^\n*/.exec(md.slice(afterMark))![0].length;
    const list = listAt(listFrom);
    return { from: m.index, listFrom: list.to > listFrom ? listFrom : afterMark, to: list.to > listFrom ? list.to : afterMark, depth: Number(m[1] ?? DEFAULT_DEPTH), own: ownOf(m.index) };
  }
  // Otherwise the first list that is one by what it holds.
  const texts = hs.map((h) => h.text);
  const line = /^(?=[ \t]*[-*+][ \t]+)/gm;
  for (let at = 0; at < md.length; ) {
    line.lastIndex = at;
    const found = line.exec(md);
    if (!found) break;
    const from = found.index;
    const list = listAt(from);
    if (list.to === from) break;
    // (A list's first line: the line before it is blank, or a heading.)
    const before = md.slice(0, from).replace(/[ \t]+$/, "");
    const starts = from === 0 || before.endsWith("\n\n") || hs.some((h) => h.end === from - 1);
    const own = ownOf(from);
    const under = own >= 0 && CONTENTS_HEADING.test(plainHeading(bare(hs[own]?.text ?? "")).trim());
    if (starts && !inCode(from) && isContentsList(list.items, under, texts.filter((_, i) => i !== own))) return { from, listFrom: from, to: list.to, depth: DEFAULT_DEPTH, own };
    at = list.to;
  }
  return null;
}

/** The heading a contents list is under, if it is right under one. */
export const contentsHeading = (md: string, hs: HeadingInFile[]): number => findContents(md, hs)?.own ?? -1;

/** What a document's headings should read. `headings`: every heading in
 *  order, the title first if it has one (`title`: whether headings[0] is
 *  it). `on`: number them; undefined: as the document says now. */

export function outline(headings: { level: number; text: string }[], title: boolean, on?: boolean, unnumbered = -1): Outline {
  // (The heading over a contents list, `unnumbered`, has no number and
  // isn't the one asked whether the document numbers its headings.)
  const body = headings.slice(title ? 1 : 0).filter((_, i) => i + (title ? 1 : 0) !== unnumbered);
  const says = saysNumbered(body.map((h) => h.text));
  // (A heading that was numbered 1 before a contents list went under it
  // still says so: its number goes, the others' stay.)
  const own = says < 0 && isNumbered(headings[unnumbered]?.text) && body.some((h) => numberOf(h.text) !== null);
  const was = says >= 0 || own;
  const numbered = on ?? was;
  const dot = was ? (NUMBER.exec(own ? headings[unnumbered].text : body[says].text)?.[2] ?? "") : "";
  const top = Math.min(...body.map((h) => h.level), 6);
  const count: number[] = [];
  const numbers: (string | null)[] = title ? [null] : [];
  const texts: string[] = title ? [headings[0].text] : [];
  for (const h of headings.slice(title ? 1 : 0)) {
    if (h === headings[unnumbered]) {
      numbers.push(null);
      texts.push(was || numbered ? bare(h.text) : h.text);
      continue;
    }
    const words = bare(h.text);
    if (!numbered) {
      numbers.push(null);
      texts.push(was || on === false ? words : h.text);
      continue;
    }
    const depth = h.level - top;
    count.length = depth + 1;
    for (let i = 0; i < depth; i++) count[i] ??= 1;
    count[depth] = (count[depth] ?? 0) + 1;
    const n = count.join(".");
    numbers.push(n);
    // A full stop after the first heading's number is kept, on numbers of
    // one part: "2." and "2.1", as documents numbered by hand have them.
    texts.push(`${n}${depth === 0 ? dot : ""} ${words}`);
  }
  return { texts, numbers, slugs: slugs(texts.map(plainHeading)) };
}

/** What a reference to a section reads. */
export const sectionText = (number: string | null, text: string): string => (number ? `Section ${number}` : plainHeading(text));

// ------------------------------------------------------------ in a file

export interface HeadingInFile { level: number; text: string; at: number; end: number; textAt: number }

/** A file's headings ("#" to "######" lines; not in code), in order. */
export function headingsIn(md: string): HeadingInFile[] {
  const code = md.includes("`") || md.includes("~~~") ? codeSpans(md) : [];
  const out: HeadingInFile[] = [];
  const re = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/gm;
  for (const m of md.matchAll(re)) {
    if (code.some(([from, to]) => m.index >= from && m.index < to)) continue;
    if (!m[2].trim()) continue;
    const textAt = m.index + m[0].indexOf(m[2], m[1].length);
    out.push({ level: m[1].length, text: m[2], at: m.index, end: m.index + m[0].length, textAt });
  }
  return out;
}

const hasTitle = (hs: { level: number }[]) => hs[0]?.level === 1;

/** The contents list's Markdown for an outline. */
export function contentsList(hs: { level: number; text: string }[], o: Outline, title: boolean, depth: number, skip = -1): string {
  const from = title ? 1 : 0;
  const top = Math.min(...hs.slice(from).map((h) => h.level), 6);
  const lines: string[] = [];
  hs.forEach((h, i) => {
    if (i < from || i === skip || h.level - top >= depth) return;
    lines.push(`${"  ".repeat(h.level - top)}- [${plainHeading(o.texts[i]).replace(/([[\]])/g, "\\$1")}](#${o.slugs[i]})`);
  });
  return lines.join("\n");
}

/** Headings numbered (or not: `on`, else as the document says), with every
 *  link to a heading, every reference to a section and the contents list
 *  kept in step; [[sec:Words]] becomes a reference. */
export function renumberHeadings(md: string, on?: boolean): string {
  const hs = headingsIn(md);
  if (!hs.length) return md;
  const title = hasTitle(hs);
  const before = slugs(hs.map((h) => plainHeading(h.text)));
  const o = outline(hs, title, on, contentsHeading(md, hs));
  let out = "";
  let at = 0;
  hs.forEach((h, i) => {
    out += md.slice(at, h.textAt) + o.texts[i];
    at = h.textAt + h.text.length;
  });
  out += md.slice(at);
  // Links: an old name to its heading's new one; a reference's words too.
  const index = new Map<string, number>();
  before.forEach((s, i) => !index.has(s) && index.set(s, i));
  o.slugs.forEach((s, i) => !index.has(s) && index.set(s, i));
  const find = (words: string) => {
    const w = plainHeading(bare(words)).toLowerCase();
    const exact = hs.findIndex((h, i) => (!title || i > 0) && plainHeading(bare(h.text)).toLowerCase() === w);
    return exact >= 0 ? exact : hs.findIndex((h, i) => (!title || i > 0) && plainHeading(bare(h.text)).toLowerCase().includes(w));
  };
  const refTo = (i: number) => `[${sectionText(o.numbers[i], o.texts[i]).replace(/([[\]])/g, "\\$1")}](#${o.slugs[i]})`;
  out = mapProse(out, (t) =>
    t
      .replace(SECTION_PLACEHOLDER, (whole, words: string) => {
        const i = find(words);
        return i >= 0 ? refTo(i) : whole;
      })
      .replace(/\[((?:[^\]\\\n]|\\.)*)\]\(#([^)\s]+)\)/g, (whole, text: string, slug: string) => {
        const i = index.get(decodeURIComponentSafe(slug).toLowerCase());
        if (i === undefined) return whole;
        const shown = text.replace(/\\([[\]])/g, "$1");
        const isRef = SECTION_TEXT.test(shown) || shown === plainHeading(bare(hs[i].text)) || shown === plainHeading(hs[i].text);
        return isRef ? refTo(i) : `[${text}](#${o.slugs[i]})`;
      }),
  );
  return rebuildContents(out);
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** A file with its contents list written as `list` at `depth` (an empty
 *  list: none), in place of the one `c` found. */
function withContents(md: string, c: ContentsInFile, list: string, depth: number): string {
  const mark = list ? contentsMark(depth) : null;
  const block = [mark, list].filter(Boolean).join("\n\n");
  const head = md.slice(0, c.from).replace(/\n+$/, "");
  const tail = md.slice(c.to).replace(/^\n+/, "");
  return [head, block, tail].filter(Boolean).join("\n\n") + (tail || !md.endsWith("\n") ? "" : "\n");
}

/** The contents list, made again from the headings. */
export function rebuildContents(md: string): string {
  const hs = headingsIn(md);
  const c = findContents(md, hs);
  if (!c) return md;
  const title = hasTitle(hs);
  // The heading the list is under ("Contents") isn't in it.
  const o = outline(hs, title, undefined, c.own);
  return withContents(md, c, contentsList(hs, o, title, c.depth, c.own), c.depth);
}

/** A contents list added to a file that has none, `depth` levels deep,
 *  before the first heading below the title and under a heading of its
 *  own; or, in one that has a list, its depth changed. Null: there are no
 *  headings to list. */
export function addContents(md: string, depth = DEFAULT_DEPTH): string | null {
  const hs = headingsIn(md);
  const c = findContents(md, hs);
  if (c) {
    const title = hasTitle(hs);
    return withContents(md, c, contentsList(hs, outline(hs, title, undefined, c.own), title, depth, c.own), depth);
  }
  const first = hs[hasTitle(hs) ? 1 : 0];
  if (!first) return null;
  // Its heading first, with a list of one item for the rule to know it
  // by; then the whole list, as a save makes it.
  const seed = `${"#".repeat(first.level)} Contents\n\n${[contentsMark(depth), "- [x](#x)"].filter(Boolean).join("\n\n")}\n\n`;
  return renumberHeadings(md.slice(0, first.at) + seed + md.slice(first.at));
}

/** A file without its contents list (its heading stays). Null: it has none. */
export function removeContents(md: string): string | null {
  const c = findContents(md);
  return c ? withContents(md, c, "", DEFAULT_DEPTH) : null;
}

/** The headings whose link name changed between two texts of a document
 *  while their words stayed (a new number, or numbers on or off): old name
 *  to new. For links to them from other documents. */
export function anchorChanges(before: string, after: string): Map<string, string> {
  const read = (md: string) => {
    const hs = headingsIn(md);
    const names = slugs(hs.map((h) => plainHeading(h.text)));
    return hs.map((h, i) => ({ words: plainHeading(bare(h.text)).toLowerCase(), name: names[i] }));
  };
  const was = read(before);
  const now = read(after);
  const kept = new Set(now.map((h) => h.name));
  const nth = new Map<string, number>();
  const out = new Map<string, string>();
  for (const h of was) {
    const n = nth.get(h.words) ?? 0;
    nth.set(h.words, n + 1);
    const same = now.filter((x) => x.words === h.words)[n];
    // (A name another heading has now is left: the link may mean that one.)
    if (same && same.name !== h.name && !kept.has(h.name)) out.set(h.name, same.name);
  }
  return out;
}

/** The contents list's depth line out, for export: the list is ordinary Markdown. */
export const stripContentsMark = (md: string): string => md.replace(new RegExp(`${CONTENTS_RE.source}\\n*`, "m"), "");

/** Problems for `check`: links to a heading that isn't there. */
export function headingProblems(md: string): string[] {
  const hs = headingsIn(md);
  const names = new Set(slugs(hs.map((h) => plainHeading(h.text))));
  const out: string[] = [];
  mapProse(md, (t) => {
    for (const m of t.matchAll(/\[((?:[^\]\\\n]|\\.)*)\]\(#([^)\s]+)\)/g)) {
      if (SECTION_TEXT.test(m[1]) && !names.has(decodeURIComponentSafe(m[2]).toLowerCase())) out.push(`“${m[1]}” links to #${m[2]}, which is no heading in this document.`);
    }
    for (const m of t.matchAll(SECTION_PLACEHOLDER)) out.push(`[[sec:${m[1]}]] matches no heading.`);
    return t;
  });
  return out;
}
