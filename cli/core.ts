// Document operations for the `simplesaurus` command, on Markdown text.
//
// Everything here produces exactly what the app produces, using the app's
// own code where it can (diagram renderers, file-format helpers, citation
// styles), so a document written by an agent is indistinguishable from one
// written in the app. No file or network access here: see simplesaurus.ts.

import { render, type DiagramKind } from "../src/diagrams/render";
import { figureProblems, figuresToEnd, pandocFigures, renumberFigures } from "../src/figures";
import { headingProblems, renumberHeadings } from "../src/headings";
import { numberedProblems, pandocNumbered, renumberNumbered, tieNumbered } from "../src/numbered";
import { MODEL_FLAG, MODEL_REASON, askModel, claimKey, claimsInMarkdown, notClaims, notClaimsBlock } from "../src/claims";
import { RENDERER, hash as hashArt, makeComment, parseComment } from "../src/diagrams/format";
import { applyArchiveBlock, archiveLinks, archivedLinks } from "../src/format/archive";
import { chartsIn, diagramFence, diagramMarkdown, hasTable, redrawCharts, upgradeCharts } from "../src/diagrams/chart-file";
import { forTarget, type Compat } from "../src/format/targets";
import { guideProblems } from "./guide-check";
import { cleanMarkdown, keepHere, keptHere, metaBlocks, metaToEnd, readMeta, setMeta, splitFrontMatter, stripMeta as stripSources, withoutFrontMatter } from "../src/format/meta";
import { withoutInk, wordsIn } from "../src/format/words";
import { refsTail } from "../src/format/insert";
import { bibtex, cslJson, pandocCitations } from "../src/format/csl";
import { AI_LINE, aiEntry, aiKey, aiSessionsBody, aiStatement, authorsPart, parseAiSessions, recordSession } from "../src/format/ai-use";
import { writeMeta } from "../src/format/meta";
import { wideTableProblem, wideTables } from "../src/format/wide-tables";
import { NARRATIVE_MARKER, ZWSP, enc, stripReview } from "../src/review/format";
import { LINE_MARKUP, addCodeNote, staleReviews } from "../src/review/file-form";
import { entryAddresses, sourceIdentity, inText, isAuthorDate, isNote, sourceInfos, citesAddress, dayMonthYear, entryMarkdown, freeKeyAmong, keyForUrl, type Citation, type CitationStyle } from "../src/citestyle";

// ------------------------------------------------------------- naming

/** The document's title: its first "# Heading", or its first line (after
 *  any front matter: a "title:" property isn't the title). */
export function titleOf(md: string): string | null {
  const lines = stripReview(withoutFrontMatter(md)).split("\n").map((l) => l.replace(/​?<!--.*?-->/g, "").trim()).filter(Boolean);
  const h1 = lines.find((l) => l.startsWith("# "))?.slice(2).trim();
  const first = lines[0]?.replace(/^#+\s*/, "").trim();
  return (h1 || first) || null;
}

/** Same rule as the app (slugify in lib.rs, Rust's is_alphanumeric):
 *  lowercase letters and digits joined by "-". */
export function slugify(title: string): string {
  let slug = "";
  for (const c of title) {
    if (/[\p{Alphabetic}\p{N}]/u.test(c)) slug += c.toLowerCase();
    else if (slug && !slug.endsWith("-")) slug += "-";
  }
  slug = [...slug.replace(/-+$/, "")].slice(0, 60).join("");
  // Windows keeps some names for devices: git there can't add "con.md".
  return DEVICE.test(slug) ? `${slug}-1` : slug || "untitled";
}

/** The names Windows keeps for devices, with or without an extension. */
export const DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

/** A free "<slug>.md" name given the names already taken. Names that differ
 *  only in their case (or in how an accent is written) are one file on
 *  Windows and macOS, so there and everywhere they are taken: writing
 *  "case.md" beside "Case.md" would replace it. */
export function freeName(taken: Set<string>, slug: string, current?: string): string {
  const same = (name: string) => name.normalize("NFC").toLowerCase();
  const used = new Set([...taken].filter((name) => name !== current).map(same));
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${slug}.md` : `${slug}-${n}.md`;
    if (name === current || !used.has(same(name))) return name;
  }
}

/** Whether a file's name was made from the title it had (`was`; none:
 *  "untitled"), with or without a number after it. A file named any other
 *  way (a note made in another program, a file renamed by hand) was named
 *  by its owner. The app's rule is the same (library.rs `named_for_title`). */
export function namedForTitle(current: string, was: string | null): boolean {
  const slug = slugify(was ?? "untitled");
  const stem = current.replace(/\.md$/, "");
  // (The number added to a taken name counts up from 2: "notes-2024" is a
  // name someone chose.)
  const n = stem.startsWith(`${slug}-`) ? stem.slice(slug.length + 1) : "";
  // ("con.md": named before slugs left devices' names alone.)
  return stem === slug || (DEVICE.test(stem) && `${stem}-1` === slug) || (/^[1-9]\d?$/.test(n) && Number(n) >= 2);
}

/** A saved document's file name: made from its title, as long as the name
 *  it has was made from the title it had; otherwise the name it has. So a
 *  folder of notes from elsewhere (an Obsidian vault) keeps its names. */
export function nameOnSave(taken: Set<string>, title: string | null, current: string, was: string | null): string {
  return namedForTitle(current, was) ? freeName(taken, slugify(title ?? "untitled"), current) : current;
}

// --------------------------------------------------------- body editing

/** Normalise before writing: hidden blocks (diagram sources, archived
 *  links) at the very end, one trailing newline. */
export function normalise(md: string): string {
  // Figures' details first: old-form ones are tied to the caption above them.
  // Charts in the old form are written in the new, a figure's data moves to
  // the appendix, and every chart is drawn from its data (chart-file.ts).
  // An older file's hidden archived copies go into its links (format/archive.ts).
  const body = metaToEnd(orderReferences(figuresToEnd(applyArchiveBlock(md.replace(/\r\n/g, "\n")))));
  return redrawCharts(renumberHeadings(renumberNumbered(renumberFigures(metaToEnd(upgradeCharts(body)))))).trimEnd() + "\n";
}

/** The reference list at the end in the order of first citation, as
 *  footnotes are numbered (entries never cited keep their place, last). */
export function orderReferences(md: string): string {
  const hidden = metaBlocks(md);
  const body = stripSources(md).trimEnd();
  const tail = refsTail(body);
  if (!tail) return md;
  const main = body.slice(0, tail.index);
  const entries = tail.text.trim().split(/\n+(?=\[\^[^\]\s]+\]:)/).map((e) => e.trimEnd());
  const order = new Map<string, number>();
  for (const m of main.matchAll(/\[\^([^\]\s]+)\](?!:)/g)) if (!order.has(m[1])) order.set(m[1], order.size);
  const keyOf = (e: string) => /^\[\^([^\]\s]+)\]:/.exec(e)![1];
  const sorted = entries.map((e, i) => ({ e, i, n: order.get(keyOf(e)) ?? Infinity })).sort((a, b) => a.n - b.n || a.i - b.i).map((x) => x.e);
  if (sorted.every((e, i) => e === entries[i])) return md;
  return `${main.trimEnd()}\n\n${sorted.join("\n\n")}\n${hidden.length ? "\n" + hidden.join("\n\n") + "\n" : ""}`;
}

/** Append a block of Markdown to the body (before the hidden blocks). */
export function appendBlock(md: string, block: string): string {
  // Bibliography entries at the end stay at the end: new text goes above them.
  const body = stripSources(md).trimEnd();
  const tail = refsTail(body);
  const main = tail ? body.slice(0, tail.index).trimEnd() : body;
  const refs = tail ? tail.text.trim() : "";
  return normalise([main, block.trim(), refs].filter(Boolean).join("\n\n") + "\n\n" + hiddenBlocks(md));
}

/** New text for a whole document keeps the old one's front matter
 *  (Obsidian's Properties) at the top, unless it brings its own. A document
 *  kept on this computer stays so: new text can't put it back into sync. */
export function keepFrontMatter(old: string, next: string): string {
  if (keptHere(old) && !keptHere(next)) next = keepHere(next, true);
  // What is known of its sources (source-details.ts) stays too: the new
  // text has their entries, and an agent isn't shown the rest.
  const sources = readMeta(old, "sources").at(-1);
  if (sources && !readMeta(next, "sources").length) next = setMeta(next, "sources", writeMeta("sources", "", sources.body));
  const { front, body } = splitFrontMatter(old);
  if (!front || splitFrontMatter(next).front) return next;
  return `${front}${/^\n*/.exec(body)![0] || "\n"}${next.replace(/^\s*\n/, "")}`;
}

const hiddenBlocks = (md: string) => metaBlocks(md).join("\n\n");

/** Ranges of the text that are not code (fenced or inline) and, unless
 *  `comments` is set, not HTML comments, so searches never match inside them. */
function proseRanges(md: string, comments = false): [number, number][] {
  const blocked: [number, number][] = [];
  const res = [/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, /`[^`\n]+`/g, ...(comments ? [] : [/<!--[\s\S]*?-->/g])];
  for (const re of res) {
    for (const m of md.matchAll(re)) blocked.push([m.index!, m.index! + m[0].length]);
  }
  blocked.sort((a, b) => a[0] - b[0]);
  const ranges: [number, number][] = [];
  let at = 0;
  for (const [a, b] of blocked) {
    if (a > at) ranges.push([at, a]);
    at = Math.max(at, b);
  }
  if (at < md.length) ranges.push([at, md.length]);
  return ranges;
}

/** Inline code spans, as CommonMark finds them: a run of N backticks is
 *  closed by the next run of exactly N (so ``a ` b`` is one span). Within a
 *  paragraph only: a blank line or a fenced block ends the search. */
export function codeSpans(md: string, skip: [number, number][] = []): [number, number][] {
  const out: [number, number][] = [];
  const runs = [...md.matchAll(/`+/g)].filter((m) => !skip.some(([a, b]) => m.index! >= a && m.index! < b));
  for (let i = 0; i < runs.length; i++) {
    const open = runs[i];
    const n = open[0].length;
    for (let j = i + 1; j < runs.length; j++) {
      if (/\n[ \t]*\n/.test(md.slice(open.index!, runs[j].index!))) break;
      if (runs[j][0].length === n) {
        out.push([open.index!, runs[j].index! + n]);
        i = j;
        break;
      }
    }
  }
  return out;
}

/** "Couldn't find …", with the nearest text in the document: the longest
 *  start of the phrase that does occur, shown in context. Markdown
 *  formatting (**bold**, `code`) is the usual reason for a miss. */
export function notFound(md: string, phrase: string, what: "text" | "note" = "text"): Error {
  const words = phrase.trim().split(/\s+/);
  // Formatting characters between the words?
  const loose = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s*_`~]+"));
  let hint = loose.exec(md)?.[0] ?? "";
  for (let n = words.length - 1; n >= 2 && !hint; n--) {
    const at = findPhrase(md, words.slice(0, n).join(" "));
    if (at >= 0) hint = md.slice(at, Math.min(md.length, at + phrase.length + 30)).split("\n")[0];
  }
  return new Error(
    `Couldn't find “${phrase}” in the document's text (${what === "note" ? "comments aren't searched, and in a code block the words must be on one line" : "code blocks and comments aren't searched"}; the text must match exactly, including Markdown such as **bold** or \`code\`).` +
      (hint ? ` Nearest text: “${hint.trim()}”` : ""),
  );
}

/** Where `phrase` first occurs in the document's prose. Inline code may be
 *  part of the phrase (a sentence like "the mode (`WAL`)"), but the phrase
 *  may not start or end inside it, nor touch code blocks or comments. */
export function findPhrase(md: string, phrase: string): number {
  if (!phrase) return -1;
  const fenced: [number, number][] = [];
  for (const re of [/^(```|~~~)[\s\S]*?^\1[^\n]*$/gm, /<!--[\s\S]*?-->/g]) {
    for (const m of md.matchAll(re)) fenced.push([m.index!, m.index! + m[0].length]);
  }
  const inline = codeSpans(md, fenced);
  const strictlyInside = (p: number) => inline.some(([a, b]) => p > a && p < b);
  for (let i = md.indexOf(phrase); i >= 0; i = md.indexOf(phrase, i + 1)) {
    const end = i + phrase.length;
    if (fenced.some(([a, b]) => i < b && end > a)) continue;
    if (strictlyInside(i) || strictlyInside(end)) continue;
    return i;
  }
  return -1;
}

/** A marker that would begin a line gets a U+200B in front, as the app
 *  does, so CommonMark doesn't turn the line into raw HTML. */
const atLineStart = (md: string, at: number) => at === 0 || md[at - 1] === "\n";
const marker = (md: string, at: number, m: string) => (atLineStart(md, at) ? ZWSP + m : m);

// --------------------------------------------------------- notes, edits

/** The line holding `at`, when it has markup before its words (a heading's
 *  #s, a list item's marker and box, a quote's >): where the line starts
 *  and where its words do. A marker put there, or a line starting with
 *  one, ends the heading or list item: the line becomes a paragraph. */
function markupOf(md: string, at: number): { line: number; words: number } | null {
  const line = md.lastIndexOf("\n", at - 1) + 1;
  const m = LINE_MARKUP.exec(md.slice(line));
  return m && m[0].length ? { line, words: line + m[0].length } : null;
}
const inMarkup = (md: string, at: number) => {
  const m = markupOf(md, at);
  return m !== null && at >= m.line && at < m.words;
};
const MARKUP_REFUSED = (words: string) =>
  new Error(`“${words}” would change the start of a heading, list item or quote (its #, marker or >), and a suggestion can only change words: suggest the change to the words after it`);

/** A note on `phrase`. Where it starts in a line's markup it starts at the
 *  line's words instead, and where it ends in a later line's markup it
 *  ends with the line before: it is on the same words for a reader. */
export function addNote(md: string, phrase: string, note: string): string {
  const at = findPhrase(md, phrase);
  if (at < 0) {
    // Words in a code block: the note is a quote under the block.
    const onCode = addCodeNote(md, phrase, note);
    if (onCode === null) throw notFound(md, phrase, "note");
    return onCode;
  }
  let [from, to] = [at, at + phrase.length];
  if (inMarkup(md, from)) from = markupOf(md, from)!.words;
  if (to > from && inMarkup(md, to)) to = Math.max(from, markupOf(md, to)!.line - 1);
  if ((from !== at || to !== at + phrase.length) && !md.slice(from, to).trim()) throw new Error(`“${phrase}” has no words outside a heading's #, a list item's marker or a quote's > to put a note on`);
  const open = marker(md, from, `<!--note: ${enc(note.trim())}-->`);
  return md.slice(0, from) + open + md.slice(from, to) + "<!--/note-->" + md.slice(to);
}

/** Suggest replacing `old` with `next` (empty: suggest deleting). Only the
 *  part that differs is marked, as in the app. */
export function suggestEdit(md: string, old: string, next: string): string {
  const at = findPhrase(md, old);
  if (at < 0) throw notFound(md, old);
  let p = 0;
  while (p < old.length && p < next.length && old[p] === next[p]) p++;
  let s = 0;
  while (s < old.length - p && s < next.length - p && old[old.length - 1 - s] === next[next.length - 1 - s]) s++;
  const from = at + p;
  const to = at + old.length - s;
  const added = next.slice(p, next.length - s);
  if (from === to && !added) return md;
  if (inMarkup(md, from) || (to > from && inMarkup(md, to))) throw MARKUP_REFUSED(old);
  let mid = "";
  if (to > from) mid += marker(md, from, "<!--del-->") + md.slice(from, to) + "<!--/del-->";
  if (added) mid += (mid ? "" : marker(md, from, "")) + `<!--add: ${enc(added)}-->`;
  return md.slice(0, from) + mid + md.slice(to);
}

/** Suggest inserting `text` just after `anchor`. */
export function suggestInsert(md: string, anchor: string, text: string): string {
  const at = findPhrase(md, anchor);
  if (at < 0) throw notFound(md, anchor);
  const end = at + anchor.length;
  if (inMarkup(md, end)) throw MARKUP_REFUSED(anchor);
  return md.slice(0, end) + `<!--add: ${enc(text)}-->` + md.slice(end);
}

// ------------------------------------------------------------- diagrams

/** A diagram as the app writes it: the art where it goes, the source in a
 *  hidden block (moved to the end of the file on write). */
export interface DiagramInFile {
  kind: DiagramKind;
  source: string;
  comment: string;
  /** The drawing's ```text block (with its fences), found by the comment's
   *  hash; null if it's gone. */
  block: string | null;
  art: string | null;
  /** Drawn by an older version of the renderer: redrawing changes it. */
  outdated: boolean;
  /** Differs from what its source draws, and not because of the renderer. */
  handEdited: boolean;
}

/** Every diagram in a file, with its drawing and its state. */
export function diagramsIn(md: string): DiagramInFile[] {
  const blocks = [...md.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)];
  return metaBlocks(md).flatMap((comment) => {
    const src = parseComment(comment);
    if (!src) return [];
    const b = blocks.find((x) => hashArt(x[1]) === src.hash);
    const art = b ? b[1] : null;
    const fresh = art !== null && render(src.kind, src.source) === art;
    return [{ kind: src.kind, source: src.source, comment, block: b ? b[0] : null, art, outdated: !fresh && src.renderer < RENDERER, handEdited: art !== null && !fresh && src.renderer >= RENDERER }];
  });
}

/** The file without the hidden sources of diagrams whose drawing is gone:
 *  no drawing in the file has its fingerprint, and none looks like what it
 *  draws (which `redrawDiagrams` would take back). A section rewritten with
 *  a new diagram in it leaves the old one's source otherwise. */
export function dropOrphanSources(md: string): { md: string; dropped: number } {
  const all = diagramsIn(md);
  const claimed = new Set(all.flatMap((d) => (d.block ? [d.block] : [])));
  const loose = [...md.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)].filter((b) => !claimed.has(b[0])).map((b) => b[1]);
  let out = md;
  let dropped = 0;
  for (const d of all.filter((x) => !x.block)) {
    const want = render(d.kind, d.source);
    if (loose.some((art) => likeness(art, want) >= 0.6)) continue;
    out = out.replace(d.comment, "");
    dropped++;
  }
  return { md: dropped ? out.replace(/\n{3,}/g, "\n\n").replace(/\n+$/, "\n") : md, dropped };
}

/** Redraw diagrams from their sources: outdated ones always, hand-edited
 *  ones only with `force`. Returns the new text and what changed. */
export function redrawDiagrams(md: string, force = false): { md: string; redrawn: number; skipped: number } {
  let out = md;
  let redrawn = 0;
  let skipped = 0;
  // A drawing changed outside Simplesaurus (a search and replace over the
  // file) no longer matches its source's fingerprint: find it among the
  // drawings no source claims, by likeness, and draw it again from the source.
  const all = diagramsIn(md);
  const claimed = new Set(all.flatMap((d) => (d.block ? [d.block] : [])));
  const loose = [...md.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)].filter((b) => !claimed.has(b[0]));
  for (const d of all.filter((x) => !x.block)) {
    const want = render(d.kind, d.source);
    let best: { block: string; score: number } | null = null;
    for (const b of loose) {
      const score = likeness(b[1], want);
      if (!best || score > best.score) best = { block: b[0], score };
    }
    if (!best || best.score < 0.6) continue;
    loose.splice(loose.findIndex((b) => b[0] === best!.block), 1);
    out = out.replace(best.block, "```text\n" + want + "\n```").replace(d.comment, makeComment(d.kind, want, d.source));
    redrawn++;
  }
  // With the source in view: a drawing that differs from it is drawn again
  // (the source is the diagram: chart-file.ts).
  for (const c of chartsIn(out).filter((x) => x.sourced).reverse()) {
    if (!render(c.kind, c.source) || render(c.kind, c.source) === c.art) continue;
    out = out.slice(0, c.start) + diagramFence(c.kind, c.source) + out.slice(c.end);
    redrawn++;
  }
  for (const d of diagramsIn(out).filter((x) => all.some((y) => y.comment === x.comment && y.block))) {
    if (!d.block || !(d.outdated || (d.handEdited && force))) {
      if (d.handEdited) skipped++;
      continue;
    }
    const art = render(d.kind, d.source);
    out = out.replace(d.block, "```text\n" + art + "\n```").replace(d.comment, makeComment(d.kind, art, d.source));
    redrawn++;
  }
  return { md: out, redrawn, skipped };
}

/** How alike two drawings are, 0 to 1: the share of their non-space
 *  characters they have in common, line by line. */
function likeness(a: string, b: string): number {
  const count = (s: string) => {
    const m = new Map<string, number>();
    for (const ch of s.replace(/\s/g, "")) m.set(ch, (m.get(ch) ?? 0) + 1);
    return m;
  };
  const ca = count(a);
  const cb = count(b);
  let common = 0;
  let total = 0;
  for (const [ch, n] of ca) common += Math.min(n, cb.get(ch) ?? 0);
  for (const n of [...ca.values(), ...cb.values()]) total += n;
  const lines = Math.min(a.split("\n").length, b.split("\n").length) / Math.max(a.split("\n").length, b.split("\n").length);
  return total ? ((2 * common) / total) * lines : 0;
}

export function diagramBlock(kind: DiagramKind, source: string): { art: string; markdown: string } {
  // As the file keeps it (chart-file.ts): the drawing, a line chart's
  // table, or the source in view under the drawing.
  const d = diagramMarkdown(kind, source);
  if (!d) throw new Error("That source draws nothing: see `simplesaurus diagram --help` for the syntax");
  return d;
}

/** Insert a block after the paragraph that contains `anchor`. */
export function insertAfterParagraph(md: string, anchor: string, block: string): string {
  const at = findPhrase(md, anchor);
  if (at < 0) throw notFound(md, anchor);
  const end = md.indexOf("\n\n", at);
  const cut = end < 0 ? md.length : end;
  return normalise(`${md.slice(0, cut).trimEnd()}\n\n${block.trim()}\n\n${md.slice(cut).replace(/^\n+/, "")}`);
}

// ------------------------------------------------------------ citations

export type { Citation };

/** A bibliography entry in the app's format, accessed on `accessed`. */
export const entryText = (c: Citation, accessed = dayMonthYear()) => entryMarkdown({ ...c, accessed });

/** Bibliography entries in the document: key -> entry text. */
export function entries(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of stripSources(md).matchAll(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm)) out.set(m[1], m[2]);
  return out;
}

/** A web address or DOI, not a link to a document in the library (whose
 *  versions are sources of their own). */
const isWebAddress = (a: string) => /^(?:https?:\/\/|doi:|10\.\d{4,}\/)/i.test(a);

/** The key of the entry that already cites `source` (a URL or DOI), if any. */
export function citedKey(md: string, source: string): string | null {
  for (const [key, text] of entries(md)) {
    if (citesAddress(entryAddresses(text).filter(isWebAddress), source)) return key;
  }
  return null;
}

export { keyForUrl };

/** A key not yet used in the document: base, base-2, … */
export function freeKey(md: string, base: string): string {
  const used = new Set([...md.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]));
  return freeKeyAmong((k) => used.has(k), base);
}

/** Add (or replace) bibliography entry `key`. */
export function setEntry(md: string, key: string, text: string): string {
  const line = `[^${key}]: ${text}`;
  const re = new RegExp(`^\\[\\^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]:.*$`, "m");
  return re.test(md) ? normalise(md.replace(re, line)) : appendBlock(md, line);
}

/** Cite `key` after `anchor` in the text, optionally in narrative form. */
/** Cite `key` at the end of `anchor`. The marker always goes before
 *  closing punctuation ("…choice[^k]." not "…choice.[^k]"), which is also
 *  where author-date styles put "(Smith, 2024)". Further markers already
 *  there are kept together: "claim[^a][^b]." */
export function citeAfter(md: string, anchor: string, key: string, narrative = false): string {
  const at = findPhrase(md, anchor);
  if (at < 0) throw notFound(md, anchor);
  let end = at + anchor.length;
  while (end > at && /[.,;:!?]/.test(md[end - 1])) end--;
  // Step past markers already cited at this spot.
  for (let m; (m = /^\[\^[^\]\s]+\](<!--cite: narrative-->)?/.exec(md.slice(end))); ) end += m[0].length;
  return md.slice(0, end) + `[^${key}]` + (narrative ? NARRATIVE_MARKER : "") + md.slice(end);
}

/** Change the document's own wording (not a suggestion), keeping citation
 *  markers and metadata. `old` must occur exactly once in the prose. */
export function replaceText(md: string, old: string, next: string): string {
  const at = findPhrase(md, old);
  if (at < 0) throw notFound(md, old);
  if (findPhrase(md.slice(at + 1), old) >= 0) throw new Error(`“${old}” occurs more than once: include more of the sentence`);
  return md.slice(0, at) + next + md.slice(at + old.length);
}

/** Every occurrence of `old` replaced with `next`: in the prose, and in
 *  diagrams' sources, whose drawings are redrawn (so renaming something
 *  renames it in the diagrams too, and they stay tied to their sources).
 *  `count` says how many places changed. */
export function replaceAll(md: string, old: string, next: string): { md: string; count: number } {
  if (!old) throw new Error("--old is empty");
  let out = md;
  let count = 0;
  for (let from = 0; ; ) {
    const rel = findPhrase(out.slice(from), old);
    if (rel < 0) break;
    const at = from + rel;
    out = out.slice(0, at) + next + out.slice(at + old.length);
    from = at + next.length;
    count++;
  }
  // A bar chart's labels are in its drawing (a line chart's and a heatmap's
  // are in its table, prose replaced above): renamed there, and drawn again
  // on save.
  for (const c of chartsIn(out).reverse()) {
    // With its source in view: renamed in its source, and drawn again.
    if (c.sourced) {
      // (Of a drawing made by hand, only its name is words: the rest is the
      // pen's colours and places, and "black" made "dark" there draws nothing.)
      const source = c.kind === "drawing" ? c.source.replace(/^name:.*$/m, (l) => l.split(old).join(next)) : c.source.split(old).join(next);
      if (source === c.source) continue;
      out = out.slice(0, c.start) + diagramFence(c.kind, source) + out.slice(c.end);
      count++;
      continue;
    }
    if (hasTable(c.kind) || !c.art.includes(old)) continue;
    // A diagram read from its drawing: renamed in its source and drawn again.
    const art = c.kind === "bar" ? c.art.split(old).join(next) : c.source ? render(c.kind, c.source.split(old).join(next)) : null;
    if (!art) continue;
    out = out.slice(0, c.start) + "```" + c.kind + "\n" + art + "\n```" + out.slice(c.end);
    count++;
  }
  for (const d of diagramsIn(out)) {
    if (!d.source.includes(old)) continue;
    const source = d.source.split(old).join(next);
    const art = render(d.kind, source);
    if (d.block) out = out.replace(d.block, "```text\n" + art + "\n```");
    out = out.replace(d.comment, makeComment(d.kind, art, source));
    count++;
  }
  if (!count) throw notFound(md, old);
  return { md: out, count };
}

/** Several replacements, each checked, applied together or not at all:
 *  `{ old, new, all? }` in order, each on the text the ones before left. */
export function replaceMany(md: string, edits: { old: string; new: string; all?: boolean }[]): { md: string; count: number } {
  let out = md;
  let count = 0;
  edits.forEach((e, i) => {
    if (typeof e?.old !== "string" || typeof e?.new !== "string") throw new Error(`edit ${i + 1}: needs "old" and "new" text`);
    try {
      if (e.all) {
        const r = replaceAll(out, e.old, e.new);
        out = r.md;
        count += r.count;
      } else {
        out = replaceText(out, e.old, e.new);
        count++;
      }
    } catch (err) {
      throw new Error(`edit ${i + 1} of ${edits.length}: ${(err as Error).message} Nothing was changed.`);
    }
  });
  return { md: out, count };
}

// --------------------------------------------------------- archived links

/** The archived copies linked in a file: original -> copy. */
export const archiveMap = (md: string): Map<string, string> => archivedLinks(applyArchiveBlock(md));

/** The file with links to `url` going to its archived copy instead. */
export function setArchive(md: string, url: string, copy: string): string {
  return normalise(archiveLinks(applyArchiveBlock(md), url, copy));
}

// ---------------------------------------------------------------- export

/** Clean Markdown for other tools: no Simplesaurus metadata, pending
 *  suggestions not applied, in-text citations written out in `style`, for
 *  its target (`o`: format/targets.ts). `pandoc`: figures and references to
 *  them as Pandoc and Quarto write them (figures.ts pandocFigures).
 *  `citeKeys`: citations as [@key], the sources in the front matter, or in
 *  the file `bibliography` it then names (`exportSources` is that file).
 *  `blocks`: add-ons' blocks as the export shows them (src/addons/export-blocks.ts).
 *  `ink`: drawings kept as they are, for a file that shows them as pictures. */
export function exportMarkdown(md: string, style: CitationStyle, o: Partial<Compat> & { bibliography?: string } = {}, blocks: (clean: string) => string = (m) => m, ink = false): string {
  let out = o.pandoc ? pandocNumbered(tieNumbered(pandocFigures(figuresToEnd(md)))) : md;
  if (o.citeKeys) return forTarget(blocks(cleanMarkdown(pandocCitations(out, o.bibliography ?? null).md)), o);
  if (isAuthorDate(style)) {
    const defs = entries(md);
    const order = [...new Set([...stripSources(md).matchAll(/\[\^([^\]\s]+)\](?!:)/g)].map((m) => m[1]))];
    const infos = sourceInfos(defs, order);
    // Comments stay in range here: the narrative marker follows a citation.
    const ranges = proseRanges(out, true);
    let result = "";
    let at = 0;
    for (const [a, b] of ranges) {
      result += out.slice(at, a);
      result += out.slice(a, b).replace(/(\s?)\[\^([^\]\s]+)\](<!--cite: narrative-->)?(?!:)/g, (_m, sp: string, key: string, narr?: string) => {
        // A note of the writer's isn't a source: its number stays.
        if (isNote(defs.get(key) ?? "")) return _m;
        const text = inText(style, infos.get(key) ?? { names: [], etAl: false, year: null }, !!narr, `“${key}”`);
        return `${sp || " "}${text}[^${key}]`;
      });
      at = b;
    }
    out = result + out.slice(at);
    // The reference list carries the same letters: "(2026)" -> "(2026a)".
    for (const [key, info] of infos) {
      const letter = info.year?.match(/^(\d{4}|n\.d\.)-?([a-z])$/);
      if (!letter) continue;
      const re = new RegExp(`^(\\[\\^${key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]:.*?\\()(${letter[1].replace(/\./g, "\\.")})(\\))`, "m");
      out = out.replace(re, (_m, a: string, y: string, b: string) => `${a}${y}${y === "n.d." ? "-" : ""}${letter[2]}${b}`);
    }
  }
  return forTarget(blocks(cleanMarkdown(out, ink)), o, { authorDate: isAuthorDate(style) });
}

/** A document's sources as data: a BibTeX file, or CSL JSON. */
export function exportSources(md: string, as: "bibtex" | "csl"): string {
  const { items } = pandocCitations(md, null);
  return as === "csl" ? cslJson(items) : bibtex(items);
}

// ----------------------------------------------------------------- tree

export const TREE_SKIP = [".git", "node_modules", "target", "__pycache__", ".venv", "venv", "dist", "build", ".DS_Store"];

// -------------------------------------------------------------- sections

export interface Heading { level: number; text: string; start: number; bodyStart: number; end: number }

/** Headings in the body (not in code or comments), with each section's
 *  extent: up to the next heading of the same or a higher level. */
export function headings(md: string): Heading[] {
  const body = stripSources(md);
  const out: Heading[] = [];
  const ranges = proseRanges(body);
  // Front matter's "# comments" aren't headings.
  const front = splitFrontMatter(body).front.length;
  // (Both are in order, so each is gone through once.)
  let r = 0;
  const inProse = (i: number) => {
    while (r < ranges.length && ranges[r]![1] <= i) r++;
    return i >= front && r < ranges.length && i >= ranges[r]![0];
  };
  for (const m of body.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)) {
    if (!inProse(m.index!)) continue;
    out.push({ level: m[1].length, text: m[2].replace(/​?<!--.*?-->/g, "").trim(), start: m.index!, bodyStart: m.index! + m[0].length, end: body.length });
  }
  // Bibliography entries at the end belong to no section.
  const refs = refsTail(body.trimEnd());
  const textEnd = refs ? refs.index : body.trimEnd().length;
  // Nor does the AI use line below the last one: it sums up the whole.
  const ai = AI_LINE.exec(body);
  const bodyEnd = ai && !body.slice(ai.index + ai[0].length, textEnd).trim() ? ai.index : textEnd;
  // From the last back: where the next heading of each level or above starts.
  const nextAt = new Array<number>(7).fill(bodyEnd);
  for (const h of [...out].reverse()) {
    h.end = Math.min(nextAt[h.level]!, bodyEnd);
    nextAt.fill(h.start, h.level);
  }
  return out;
}

/** A heading as it is read: a link's words without its address, no marks. */
const asRead = (text: string) => text.replace(/!?\[([^\]]*)\](?:\([^)]*\)|\[[^\]]*\])?/g, "$1").replace(/[*`\\]/g, "").trim().toLowerCase();

/** The first ten of a list in an error, and how many more there are. */
const firstFew = (lines: string[], more: string) => [...lines.slice(0, 10), ...(lines.length > 10 ? [`… and ${lines.length - 10} more${more}`] : [])].join("\n  ");

/** The heading called `name`: its text, or the start of it, as written or as
 *  it is read ("0.8.4" for "[v0.8.4](https://…) - 2026-01-02"). Where several
 *  headings share their words (each part's "Its job"), `name` says which by
 *  the headings above it: "Editor > Its job". Two the same all the way up
 *  (an add-on's result inserted twice) are told apart by `nth`, counting
 *  from 1 in the order they come. */
export function findHeading(md: string, name: string, nth?: number): Heading {
  const hs = headings(md);
  const clean = (t: string) => t.replace(/^#+\s*/, "").trim().toLowerCase();
  const among = (from: Heading[], want: string) => {
    const exact = from.filter((h) => h.text.toLowerCase() === want);
    if (exact.length) return exact;
    const starts = from.filter((h) => h.text.toLowerCase().startsWith(want));
    if (starts.length || !want) return starts;
    // Whole words of it: "0.8.4" isn't 0.8.40.
    return from.filter((h) => {
      const read = asRead(h.text).replace(/^(?:version\s+|v)(?=\d)/, "");
      return read.startsWith(want) && !/^[\p{L}\p{N}]|^\.\d/u.test(read.slice(want.length));
    });
  };
  /** The headings above `h`, outermost first, and `h`. */
  const path = (h: Heading) => [...hs.filter((p) => p.start < h.start && h.start < p.end), h].map((p) => p.text).join(" > ");
  let found = among(hs, clean(name));
  // (A heading may have " > " in its own words: that reading comes first.)
  if (found.length !== 1 && /\s>\s/.test(name)) {
    const steps = name.split(/\s+>\s+/).map(clean);
    found = steps.reduce<Heading[]>((under, want, i) => among(i === 0 ? hs : hs.filter((h) => under.some((p) => p.start < h.start && h.start < p.end)), want), []);
  }
  if (nth !== undefined) {
    if (!Number.isInteger(nth) || nth < 1) throw new Error("--nth is a number from 1");
    const h = found[nth - 1];
    if (h) return h;
    throw new Error(found.length ? `“${name}” matches ${found.length} heading${found.length === 1 ? "" : "s"}, so there is no ${nth}` : `no heading “${name}”`);
  }
  if (found.length === 1) return found[0]!;
  if (found.length) {
    const paths = found.map(path);
    // Told apart by the headings above them; else, by where they are.
    if (new Set(paths).size === paths.length) throw new Error(`“${name}” matches ${found.length} headings; say which by the heading above it:\n  ${firstFew(paths.map((p) => `"${p}"`), "")}\n(or choose one with --nth N, counting from 1)`);
    const body = stripSources(md);
    const lineOf = (at: number) => body.slice(0, at).split("\n").length;
    throw new Error(`“${name}” matches ${found.length} headings, some the same all the way up:\n  ${firstFew(found.map((h, i) => `${i + 1}. line ${lineOf(h.start)}: "${paths[i]}"`), "")}\nChoose one with --nth N.`);
  }
  throw new Error(`no heading “${name}”. Headings:\n  ${firstFew(hs.map((h) => `${"#".repeat(h.level)} ${h.text}`), ": simplesaurus outline lists them all")}`);
}

/** The outline: one line per heading, indented, with its word count. */
export function outline(md: string): string {
  const body = stripSources(md);
  return headings(md)
    .map((h, i, all) => {
      const own = body.slice(h.bodyStart, all[i + 1]?.start ?? h.end);
      const words = wordsIn(stripReview(withoutInk(own)));
      return `${"  ".repeat(h.level - 1)}${"#".repeat(h.level)} ${h.text}  (${words} words)`;
    })
    .join("\n");
}

export function readSection(md: string, name: string, nth?: number): string {
  const h = findHeading(md, name, nth);
  return stripSources(md).slice(h.start, h.end).trim() + "\n";
}

/** Replace (or append to) the content under a heading; the heading stays. */
/** Add a new section: after the section `after` (and its subsections), at
 *  the same level as it; or without `after`, at the end of the body. */
export function createSection(md: string, name: string, content: string, after?: string, level?: number): string {
  const title = name.replace(/^#+\s*/, "").trim();
  if (headings(md).some((h) => h.text.toLowerCase() === title.toLowerCase())) throw new Error(`there is already a section “${title}”: write to it with --write or --append`);
  const lead = /^\s*#{1,6}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(content);
  if (lead && lead[1].trim().toLowerCase() === title.toLowerCase()) content = content.slice(lead[0].length);
  if (!after) return appendBlock(md, `${"#".repeat(level ?? 2)} ${title}\n\n${content.trim()}`);
  const h = findHeading(md, after);
  const body = stripSources(md);
  const block = `${"#".repeat(level ?? h.level)} ${title}\n\n${content.trim()}`;
  return normalise(`${body.slice(0, h.end).trimEnd()}\n\n${block}\n\n${body.slice(h.end).replace(/^\n+/, "")}\n\n${hiddenBlocks(md)}`);
}

/** Take out a section: its heading, its text and its subsections. */
export function deleteSection(md: string, name: string, nth?: number): { md: string; heading: Heading } {
  const h = findHeading(md, name, nth);
  const body = stripSources(md);
  return { md: normalise(`${body.slice(0, h.start).trimEnd()}\n\n${body.slice(h.end).replace(/^\n+/, "")}\n\n${hiddenBlocks(md)}`), heading: h };
}

export function writeSection(md: string, name: string, content: string, mode: "replace" | "append", nth?: number): string {
  const h = findHeading(md, name, nth);
  const body = stripSources(md);
  // The section's heading stays; text that starts with the same heading
  // (a common way to write a section) would otherwise repeat it.
  const same = (t: string) => t.trim().replace(/\s+/g, " ").toLowerCase();
  const lead = /^\s*#{1,6}\s+(.+?)\s*#*\s*(?:\n|$)/.exec(content);
  if (lead && same(lead[1]) === same(h.text)) content = content.slice(lead[0].length);
  const existing = body.slice(h.bodyStart, h.end).trim();
  const inner = mode === "append" && existing ? `${existing}\n\n${content.trim()}` : content.trim();
  const next = `${body.slice(0, h.bodyStart)}\n\n${inner}\n\n${body.slice(h.end).replace(/^\n+/, "")}`;
  return normalise(next + "\n\n" + hiddenBlocks(md));
}

// ----------------------------------------------------------------- check

/** Mark the sentence containing `text` as not a claim (see claims.ts):
 *  one the rules flag, or one the local model may flag. */
export function markNotClaim(md: string, text: string): { md: string; sentence: string } {
  const found = claimsInMarkdown(md, (s) => (askModel(s) ? [MODEL_REASON] : [])).find((c) => c.text.includes(text.trim()));
  if (!found) throw new Error(`No flagged claim contains “${text}” (simplesaurus check and simplesaurus claims list them).`);
  const keys = notClaims(md).add(claimKey(found.text));
  return { md: normalise(setMeta(md, "not-claims", notClaimsBlock(keys))), sentence: found.text };
}

/** For `simplesaurus claims`: the sentences to ask the local model about,
 *  as the app's check chooses them: uncited prose the rules don't flag, not
 *  marked "Not a claim", and worth asking (askModel). */
export function sentencesForModel(md: string): string[] {
  const dismissed = notClaims(md);
  const out = new Set<string>();
  claimsInMarkdown(md, (s) => {
    if (askModel(s) && !dismissed.has(claimKey(s))) out.add(s);
    return [];
  });
  return [...out];
}

/** The sentences the local model flagged, given its chances for each
 *  (sentence → 0–1, from sentencesForModel), in document order. */
export function modelClaims(md: string, chances: Map<string, number>): { text: string; chance: number }[] {
  return claimsInMarkdown(md, (s) => ((chances.get(s) ?? 0) >= MODEL_FLAG ? [MODEL_REASON] : []))
    .filter((c) => c.reasons.some((r) => r.kind === "model"))
    .map((c) => ({ text: c.text, chance: chances.get(c.text) ?? 0 }));
}

/** The hint after a flagged sentence. */
export const notClaimHint = (sentence: string) => `(Not a claim? simplesaurus not-claim <doc> "${sentence.slice(0, 40)}")`;

export interface Problem { kind: string; detail: string }

/** Everything that keeps a document from being finished. `templates` are
 *  the library's template texts: lines copied from them unchanged are
 *  guidance that was meant to be replaced. */
export function checkDocument(md: string, templates: string[] = [], diagramsOk: (src: string) => string[] = () => [], opts: { aiStatement?: boolean } = {}): Problem[] {
  const problems: Problem[] = [];
  const body = stripReview(withoutFrontMatter(stripSources(md)));
  const prose = proseRanges(body).map(([a, b]) => body.slice(a, b)).join("\n");

  if (!titleOf(md)) problems.push({ kind: "title", detail: "The document has no title: start it with “# Title”." });

  // Placeholders: <topic>, and phrases in angle brackets such as <branch,
  // merge request or commit> (not HTML: no "=" or "/" inside).
  const HTML_TAGS = /^<\/?(?:a|abbr|b|br|cite|code|del|details|div|em|hr|i|img|ins|kbd|mark|p|q|s|samp|small|span|strong|sub|summary|sup|time|u|var|wbr|figure|figcaption|table|tr|td|th)>$/i;
  for (const m of [...prose.matchAll(/<[a-z][a-z-]*>|<[a-z][a-z]*[ ,][^<>=/\n]{2,80}>|\{\{date\}\}|DM-NNNN|TODO|TBD|lorem ipsum/gi)].filter((m) => !HTML_TAGS.test(m[0]))) {
    problems.push({ kind: "placeholder", detail: `Placeholder left in: “${m[0]}”.` });
  }
  // What only a person can supply, marked by whoever wrote the draft.
  for (const m of prose.matchAll(/\[NEEDS INPUT:?\s*([^\]]*)\]/g)) {
    problems.push({ kind: "needs input", detail: `Waiting for a person: “${m[1].trim() || m[0]}”.` });
  }
  const templateLines = new Set(
    templates.flatMap((t) => t.split("\n")).map((l) => l.trim()).filter((l) => l.length > 25 && !l.startsWith("#") && !l.startsWith("|")),
  );
  for (const line of new Set(prose.split("\n").map((l) => l.trim()))) {
    if (templateLines.has(line)) problems.push({ kind: "template text", detail: `Template guidance left in: “${line}”.` });
  }

  // (Read once: a long document has hundreds of headings.)
  const text = stripSources(md);
  for (const [h, next] of headings(md).map((h, i, all) => [h, all[i + 1]] as const)) {
    const inner = stripReview(text.slice(h.bodyStart, h.end)).trim();
    const firstSub = next && next.start < h.end ? next : undefined;
    if (!inner && !firstSub) problems.push({ kind: "empty section", detail: `“${h.text}” has nothing under it.` });
    // Only the section's own text, up to its first subsection: an item is
    // reported once, under the heading it sits under.
    const own = firstSub ? stripReview(text.slice(h.bodyStart, firstSub.start)) : inner;
    if (/^-\s+\[\s\]\s*$/m.test(own) || /^[-*]\s*$/m.test(own)) problems.push({ kind: "empty item", detail: `“${h.text}” has an empty list item.` });
  }

  const defs = entries(md);
  const cited = new Set([...prose.matchAll(/\[\^([^\]\s]+)\](?!:)/g)].map((m) => m[1]));
  for (const key of cited) if (!defs.has(key)) problems.push({ kind: "citation", detail: `[^${key}] is cited but has no bibliography entry.` });
  for (const [key, text] of defs) {
    if (!cited.has(key)) problems.push({ kind: "citation", detail: `The entry [^${key}] is never cited in the text.` });
    if (!text.trim()) problems.push({ kind: "citation", detail: `The entry [^${key}] is empty.` });
  }
  // One source, one entry: the same address under two keys is listed twice.
  const seen = new Map<string, string>();
  for (const [key, text] of defs) {
    const raw = entryAddresses(text).find(isWebAddress);
    if (raw) {
      const id = sourceIdentity(raw);
      const first = seen.get(id);
      if (first) problems.push({ kind: "duplicate citation", detail: `[^${first}] and [^${key}] are the same source (${raw}): cite one key and remove the other entry.` });
      else seen.set(id, key);
    }
  }

  // Suggestions and notes written as quotes (review/file-form.ts) whose
  // words aren't in the paragraph above once only: never put on a guess.
  for (const s of staleReviews(md))
    problems.push({ kind: "stale suggestion", detail: `“${s.replace(/\*\*/g, "")}”: its words aren't in the paragraph above it, or are there more than once. Quote enough words to be found once, or remove it if it's done.` });
  // Diagrams: every source must still draw its art, and draw it fully.
  for (const f of figureProblems(md)) problems.push({ kind: "figure", detail: f });
  for (const f of numberedProblems(md)) problems.push({ kind: "reference", detail: f });
  for (const f of headingProblems(md)) problems.push({ kind: "reference", detail: f });
  for (const t of wideTables(md)) problems.push({ kind: "wide table", detail: wideTableProblem(t) });
  // The command writes what Claude did; how the author used it and that
  // they checked its work is theirs to say (ai-use.ts), asked for only when
  // Settings → Agents → Ask for my AI statement is on.
  const ai = AI_LINE.exec(stripSources(md))?.[0];
  if (opts.aiStatement && ai && !authorsPart(ai))
    problems.push({
      kind: "needs input",
      detail:
        "Waiting for a person: the AI use line says what Claude did; after it, the author says how they used it and that they checked its work (for example “I used it to draft sections from my notes, then reviewed and edited them, and take responsibility for the content.”). Leave this for the user.",
    });

  // Claims that may need a source (claims.ts): rules, so some are wrong;
  // `simplesaurus not-claim` records a sentence that isn't one.
  for (const c of claimsInMarkdown(md)) problems.push({ kind: "unsourced claim", detail: `“${c.text}” ${c.reasons.map((r) => r.why).join(" ")} ${notClaimHint(c.text)}` });
  for (const c of chartsIn(md)) {
    if (!c.source)
      problems.push({
        kind: "diagram",
        detail:
          hasTable(c.kind)
            ? c.kind === "heatmap"
              ? "A heatmap has no table of its data (under it, or for a figure in the appendix as “Data for Figure N”), so it can't be drawn again."
              : "A line chart has no table of its data (under it, or for a figure in the appendix as “Data for Figure N”), so it can't be drawn again."
            : c.kind === "bar"
              ? "A bar chart's drawing has a line that isn't a bar (“Label │███ value”)."
              : c.kind === "progress"
                ? "A progress chart's drawing isn't a bar line (“Label │███░░░│”) with its value on the line under it, bar after bar."
              : `A ${c.kind} diagram's drawing was changed by hand so that it can't be read back as one: it is kept as it is, but can't be edited as a diagram. Draw it again with simplesaurus diagram ${c.kind}, or mark the block \`\`\`text to keep it as plain text.`,
      });
    else {
      for (const w of diagramsOk(`${c.kind}\n${c.source}`)) problems.push({ kind: "diagram", detail: w });
      if (c.sourced && render(c.kind, c.source) !== c.art)
        problems.push({ kind: "diagram", detail: `A ${c.kind} diagram's drawing differs from its source under it. It is drawn again from the source when the document is next written or opened; simplesaurus diagram --redraw <doc> does it now.` });
    }
  }
  // Sources no drawing in the file has, or looks like (dropOrphanSources).
  const kept = dropOrphanSources(md).md;
  const orphans = new Set(diagramsIn(md).filter((d) => !d.block && !kept.includes(d.comment)).map((d) => d.comment));
  for (const d of diagramsIn(md)) {
    for (const w of diagramsOk(`${d.kind}\n${d.source}`)) problems.push({ kind: "diagram", detail: w });
    if (d.art === null)
      problems.push({
        kind: "diagram",
        detail: orphans.has(d.comment)
          ? `A ${d.kind} diagram's source is left at the end of the file, but its drawing is gone (replaced or deleted); simplesaurus diagram --redraw <doc> removes it (as does any change through simplesaurus).`
          : `A ${d.kind} diagram's drawing was changed outside Simplesaurus, so it no longer matches its source; draw it again with simplesaurus diagram --redraw <doc>.`,
      });
    else if (d.handEdited) problems.push({ kind: "diagram", detail: `A ${d.kind} diagram was edited by hand, so its drawing no longer matches its source. Redraw it from the source (simplesaurus diagram --redraw <doc> --force), or make it plain text in the app.` });
  }
  // A codebase guide's own rules (guide-check.ts).
  problems.push(...guideProblems(md));
  return problems;
}

// ------------------------------------------------------------ AI use

/** Notes and suggested edits in a file (a replacement, a deletion
 *  followed by its insertion, is one). */
export const reviewMarks = (md: string): number => (md.match(/<!--note:|<!--del-->[\s\S]*?<!--\/del-->(?:\u200b?<!--add:[\s\S]*?-->)?|<!--add:/g) ?? []).length;

/** Words `after` has that `before` hasn't: each word counted as often as
 *  it occurs more often (so rewriting a passage counts the new words, not
 *  the change in length, and replacing a template's guide counts in full). */
export function wordsAdded(before: string, after: string): number {
  const words = (md: string) => {
    const m = new Map<string, number>();
    const body = stripReview(withoutFrontMatter(stripSources(md)))
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/^\[\^[^\]\s]+\]:.*$/gm, "")
      .replace(AI_LINE, "");
    for (const w of body.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  };
  const a = words(before);
  let n = 0;
  for (const [w, c] of words(after)) n += Math.max(0, c - (a.get(w) ?? 0));
  return n;
}

/** `after`, with this write by Claude session `id` (as `model`) recorded
 *  (ai-use.ts): the hidden list of sessions, the AI use paragraph's first
 *  sentence citing each (the author's own words after it kept), and their
 *  entries. `before` is the file as it was, to count what the write added. */
export function recordAiUse(before: string, after: string, w: { id: string; date: string; url: string | null; model?: string | null }): string {
  const words = wordsAdded(before, after);
  const reviews = reviewMarks(after) - reviewMarks(before);
  const list = recordSession(parseAiSessions(readMeta(after, "ai").at(-1)?.body), { ...w, words, reviews });
  let md = setMeta(after, "ai", writeMeta("ai", "", aiSessionsBody(list)));
  const line = aiStatement(list);
  if (!line) return md;
  // The paragraph moves to the end of the body each time: it sums up the
  // whole. What the author wrote after the command's sentence stays.
  const old = AI_LINE.exec(md)?.[0];
  const own = old ? authorsPart(old) : "";
  md = md.replace(new RegExp(`\\n*${AI_LINE.source}\\n*`, "m"), "\n\n");
  md = appendBlock(md, own ? `${line} ${own}` : line);
  for (const s of list.filter((x) => x.words > 0 || x.reviews > 0)) md = setEntry(md, aiKey(s), aiEntry(s));
  return md;
}
