// Finding documents: `simplesaurus search` (which documents say something,
// and where), and the documents an unknown name was probably meant to be.
// No files or network here: the command reads the library and passes it in.

import { stripMeta, withoutFrontMatter } from "../src/format/meta";
import { withoutInk, wordsIn } from "../src/format/words";
import { headingsIn } from "../src/headings";

export interface Found {
  id: string;
  title: string;
  /** The title has every word. */
  inTitle: boolean;
  /** How many lines have every word; when none has, how many have some. */
  count: number;
  /** It has every word, but in no one line: `lines` is the one with the most. */
  apart: boolean;
  /** The first of those lines: the line's number in the file, its text, and
   *  the heading it is under, as `simplesaurus section` takes it. */
  lines: { line: number; text: string; heading: string }[];
  /** How it begins, when only its title has the words. */
  start: string;
  /** It says that another has taken its place, or is in an archive. */
  old: boolean;
  words: number;
  modified: number;
}

/** A document with some of the words, when none has them all. */
export interface Near {
  id: string;
  title: string;
  has: string[];
}

export interface SearchOptions {
  /** How many lines to give for each document. */
  perDoc?: number;
  /** "plan" doesn't find "planning". */
  wholeWords?: boolean;
}

interface Searched {
  id: string;
  title: string;
  text: string;
  modified?: number;
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const fold = (s: string) => s.toLowerCase();

/** What to look for, one test for each word or "quoted phrase". A word is
 *  found inside a longer one ("release" in "releases"), and a plural finds
 *  its singular too, unless only whole words count. */
function termsOf(query: string, wholeWords: boolean): { term: string; has: (folded: string) => boolean }[] {
  const phrases = [...query.matchAll(/"([^"]+)"/g)].map((m) => fold(m[1].trim())).filter(Boolean);
  const singles = words(query.replace(/"[^"]*"/g, " "));
  return [...new Set([...phrases, ...singles])].map((term) => {
    if (wholeWords) {
      const re = new RegExp(`(?<![\\p{L}\\p{N}])${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "u");
      return { term, has: (s) => re.test(s) };
    }
    const one = term.length >= 5 && !term.includes(" ") && /[^sui]s$/.test(term) ? term.slice(0, -1) : term;
    return { term, has: (s) => s.includes(one) };
  });
}

/** The heading each of `lines` (numbers from 1) is under, "" above the first,
 *  with those above it but the title: "0.2.1 > Security", as `section` takes
 *  it. In a changelog the one above is the version. */
function headingsOver(md: string, lines: number[]): string[] {
  const all = headingsIn(md);
  const starts = [0];
  for (let i = md.indexOf("\n"); i >= 0; i = md.indexOf("\n", i + 1)) starts.push(i + 1);
  return lines.map((line) => {
    const at = starts[line - 1] ?? 0;
    const i = all.findLastIndex((h) => h.at <= at);
    if (i < 0) return "";
    const path = [all[i]!];
    for (let j = i - 1; j >= 0; j--) if (all[j]!.level < path[0]!.level) path.unshift(all[j]!);
    if (path.length > 1 && path[0] === all[0] && path[0]!.level === 1) path.shift();
    return path.map((h) => h.text).join(" > ");
  });
}

/** Does a document say, where it starts, that it isn't the one to go by? Or
 *  is it kept in a folder for those? */
function isOld(id: string, text: string): boolean {
  const start = text.slice(0, 2000);
  return /\bsuperseded (?:by|on)\b|\b(?:page|document|guide) is (?:now )?(?:out of date|outdated|obsolete|archived)\b/i.test(start) || id.split("/").slice(0, -1).some((f) => /^(?:archived?|old|superseded|obsolete)$/i.test(f));
}

/** The first line of a document's own words, after its headings. */
const startOf = (kept: string[]) => kept.find((l) => /[\p{L}\p{N}]/u.test(l) && !/^\s*#/.test(l))?.trim() ?? "";

/** The documents that have every word of `query` (in any order, capitals
 *  ignored; "quoted words" as a phrase), best first: a title that has them,
 *  then the most lines with all of them, then documents that have them only
 *  in different lines; one that says it is out of date after those that
 *  don't, and the newer first between two alike. Hidden blocks and
 *  front matter aren't searched: they aren't what the document says.
 *
 *  `docs` is gone through once and each text let go, so that a library larger
 *  than the memory can be searched. `terms`: how many documents have each
 *  word on its own, to say why nothing has them all; `near`: then, those
 *  with some of them, the rarest words counting most. */
export function searchLibrary(docs: Iterable<Searched>, query: string, { perDoc = 3, wholeWords = false }: SearchOptions = {}): { found: Found[]; terms: { term: string; docs: number }[]; near: Near[]; searched: number } {
  const terms = termsOf(query, wholeWords);
  const seen = terms.map(() => 0);
  const found: Found[] = [];
  const partly: { id: string; title: string; has: number[] }[] = [];
  let searched = 0;
  for (const d of docs) {
    searched++;
    if (!terms.length) continue;
    // Most documents end here, before the work of taking out what is hidden.
    const title = fold(d.title);
    const own = withoutInk(d.text);
    const whole = fold(own);
    const has = terms.flatMap((t, i) => (t.has(whole) || t.has(title) ? [i] : []));
    for (const i of has) seen[i]!++;
    if (has.length < terms.length) {
      if (has.length && !found.length) partly.push({ id: d.id, title: d.title, has });
      continue;
    }

    // Line numbers are the file's: what is left out is blanked, not removed.
    const said = stripMeta(withoutFrontMatter(own)).split("\n");
    const kept = new Set(said);
    const inTitle = terms.every((t) => t.has(title));
    const full: { line: number; text: string }[] = [];
    const some: { line: number; text: string; n: number }[] = [];
    let [fullCount, someCount] = [0, 0];
    const got = new Set(terms.filter((t) => t.has(title)));
    d.text.split("\n").forEach((text, i) => {
      if (!kept.has(text)) return;
      const line = fold(text);
      const here = terms.filter((t) => t.has(line));
      if (!here.length) return;
      for (const t of here) got.add(t);
      if (here.length === terms.length) {
        fullCount++;
        if (full.length < perDoc) full.push({ line: i + 1, text: text.trim() });
      } else {
        someCount++;
        some.push({ line: i + 1, text: text.trim(), n: here.length });
      }
    });
    if (got.size < terms.length) continue;
    const apart = !fullCount && !inTitle;
    // (One line of those: they are the weaker finds.)
    const lines = apart ? some.sort((a, b) => b.n - a.n || a.line - b.line).slice(0, 1) : full;
    const over = headingsOver(d.text, lines.map((l) => l.line));
    found.push({
      id: d.id,
      title: d.title,
      inTitle,
      count: apart ? someCount : fullCount,
      apart,
      lines: lines.map((l, i) => ({ line: l.line, text: l.text, heading: over[i]! })),
      start: lines.some((l) => !/^\s*#/.test(l.text)) ? "" : startOf(said),
      old: isOld(d.id, d.text),
      words: wordsIn(own),
      modified: d.modified ?? 0,
    });
  }
  found.sort((a, b) => Number(a.old) - Number(b.old) || Number(b.inTitle) - Number(a.inTitle) || Number(a.apart) - Number(b.apart) || b.count - a.count || b.modified - a.modified || a.id.localeCompare(b.id));
  const rarity = (has: number[]) => has.reduce((n, i) => n + 1 / seen[i]!, 0);
  const near = found.length ? [] : partly.sort((a, b) => b.has.length - a.has.length || rarity(b.has) - rarity(a.has) || a.id.localeCompare(b.id)).slice(0, 5);
  return { found, terms: terms.map((t, i) => ({ term: t.term, docs: seen[i]! })), near: near.map((n) => ({ id: n.id, title: n.title, has: n.has.map((i) => terms[i]!.term) })), searched };
}

export const searchDocs = (docs: Iterable<Searched>, query: string, options?: SearchOptions): Found[] => searchLibrary(docs, query, options).found;

/** How many of `ids` are in each folder just inside `within` ("" is the
 *  library), most first; those in no folder there are left out. */
export function byFolder(ids: string[], within = ""): { folder: string; count: number }[] {
  const n = new Map<string, number>();
  const start = within ? `${within}/` : "";
  for (const id of ids) {
    const end = id.startsWith(start) ? id.indexOf("/", start.length) : -1;
    if (end > 0) n.set(id.slice(0, end), (n.get(id.slice(0, end)) ?? 0) + 1);
  }
  return [...n].map(([folder, count]) => ({ folder, count })).sort((a, b) => b.count - a.count || a.folder.localeCompare(b.folder));
}

/** One found line, cut to fit around its first word found. */
export function excerpt(text: string, query: string, width = 160): string {
  if (text.length <= width) return text;
  const first = words(query)[0] ?? "";
  const at = Math.max(0, fold(text).indexOf(first));
  const from = Math.max(0, Math.min(at - Math.floor(width / 3), text.length - width));
  return `${from > 0 ? "…" : ""}${text.slice(from, from + width).trim()}${from + width < text.length ? "…" : ""}`;
}

/** The documents `ref` was probably meant to be, nearest first (at most
 *  `most`): those whose id or title holds it, then those sharing most of
 *  its words. None when nothing is near. */
export function nearestDocs(ref: string, docs: { id: string; title: string }[], most = 3): { id: string; title: string }[] {
  const want = fold(ref.replace(/\.md$/, ""));
  const wanted = new Set(words(want));
  if (!wanted.size) return [];
  const scored = docs.map((d) => {
    const name = fold(d.id.replace(/\.md$/, ""));
    const title = fold(d.title);
    const theirs = new Set([...words(name), ...words(title)]);
    const shared = [...wanted].filter((w) => theirs.has(w)).length;
    // Holding the whole of what was typed beats sharing words with it.
    const score = name.includes(want) || title.includes(want) ? 2 : shared / wanted.size;
    return { d, score };
  });
  return scored
    .filter((s) => s.score >= 0.5)
    .sort((a, b) => b.score - a.score || a.d.id.localeCompare(b.d.id))
    .slice(0, most)
    .map((s) => s.d);
}

const lower = (s: string) => s.trim().toLowerCase();

/** The links between documents in `md` ("[[Name]]", "[[Name#Heading]]") that
 *  lead nowhere, each with why. `open`: the parts of it that aren't code.
 *  `find`: the text of the document a name means, or null; "" is `md`'s own. */
export function brokenLinks(md: string, open: [number, number][], find: (name: string) => string | null): string[] {
  const out = new Set<string>();
  for (const m of md.matchAll(/(!?)\[\[([^\]|#\n\\]*)(?:#([^\]|\n\\]*))?(?:\\?\|[^\]\n]*)?\]\]/g)) {
    const [whole, picture, name = "", heading] = m;
    // Not a picture, a file of another kind, or a figure or section by number.
    if (picture || /^(?:fig|tbl|eq|thm|sec|diagram):/.test(name) || /\.(?!md$)[a-z0-9]{2,5}$/i.test(name.trim()) || (!name.trim() && !heading)) continue;
    if (!open.some(([a, b]) => m.index >= a && m.index < b)) continue;
    const text = name.trim() ? find(name.trim()) : md;
    if (text === null) out.add(`${whole} links to no document in the library`);
    else if (heading && !heading.startsWith("^") && !headingsIn(text).some((h) => lower(h.text) === lower(heading))) out.add(`${whole}: that document has no heading “${heading.trim()}”`);
  }
  return [...out];
}
