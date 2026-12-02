// Finding documents: `simplesaurus search` (which documents say something,
// and where), and the documents an unknown name was probably meant to be.
// No files or network here: the command reads the library and passes it in.

import { stripMeta, withoutFrontMatter } from "../src/format/meta";

export interface Found {
  id: string;
  title: string;
  /** The title has every word. */
  inTitle: boolean;
  /** How many lines have every word. */
  count: number;
  /** The first of those lines: the line's number in the file, and its text. */
  lines: { line: number; text: string }[];
}

const words = (s: string) => s.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const fold = (s: string) => s.toLowerCase();

/** The documents with a line holding every word of `query` (in any order,
 *  capitals ignored; "quoted words" as a phrase), best first: a title that
 *  has them, then the most lines. Hidden blocks and front matter aren't
 *  searched: they aren't what the document says. */
export function searchDocs(docs: { id: string; title: string; text: string }[], query: string, perDoc = 3): Found[] {
  const phrases = [...query.matchAll(/"([^"]+)"/g)].map((m) => fold(m[1].trim())).filter(Boolean);
  const terms = [...phrases, ...words(query.replace(/"[^"]*"/g, " "))];
  if (!terms.length) return [];
  const has = (line: string) => terms.every((t) => fold(line).includes(t));
  const out: Found[] = [];
  for (const d of docs) {
    // Line numbers are the file's: what is left out is blanked, not removed.
    const kept = new Set(stripMeta(withoutFrontMatter(d.text)).split("\n"));
    const found: Found = { id: d.id, title: d.title, inTitle: has(d.title), count: 0, lines: [] };
    d.text.split("\n").forEach((text, i) => {
      if (!kept.has(text) || !has(text)) return;
      found.count++;
      if (found.lines.length < perDoc) found.lines.push({ line: i + 1, text: text.trim() });
    });
    if (found.count || found.inTitle) out.push(found);
  }
  return out.sort((a, b) => Number(b.inTitle) - Number(a.inTitle) || b.count - a.count || a.id.localeCompare(b.id));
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
