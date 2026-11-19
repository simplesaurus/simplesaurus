// Document operations for the `simplesaurus` command, on Markdown text.
//
// Everything here produces exactly what the app produces, using the app's
// own code where it can (diagram renderers, file-format helpers, citation
// styles), so a document written by an agent is indistinguishable from one
// written in the app. No file or network access here: see simplesaurus.ts.

import { render, type DiagramKind } from "../src/diagrams/render";
import { figureProblems, renumberFigures, stripFigures } from "../src/figures";
import { claimKey, claimsInMarkdown, notClaims, notClaimsBlock, NOT_CLAIMS } from "../src/claims";
import { RENDERER, hash as hashArt, makeComment, parseComment, sourcesToEnd, stripSources } from "../src/diagrams/format";
import { NARRATIVE_MARKER, ZWSP, enc, stripReview } from "../src/review/format";
import { sourceIdentity, inText, isAuthorDate, referenceAuthors, repositoryOwner, siteName, sourceInfos, type CitationStyle } from "../src/citestyle";

// ------------------------------------------------------------- naming

/** The document's title: its first "# Heading", or its first line. */
export function titleOf(md: string): string | null {
  const lines = stripReview(md).split("\n").map((l) => l.replace(/​?<!--.*?-->/g, "").trim()).filter(Boolean);
  const h1 = lines.find((l) => l.startsWith("# "))?.slice(2).trim();
  const first = lines[0]?.replace(/^#+\s*/, "").trim();
  return (h1 || first) || null;
}

/** Same rule as the app: lowercase letters and digits joined by "-". */
export function slugify(title: string): string {
  let slug = "";
  for (const c of title) {
    if (/[\p{L}\p{N}]/u.test(c)) slug += c.toLowerCase();
    else if (slug && !slug.endsWith("-")) slug += "-";
  }
  slug = [...slug.replace(/-+$/, "")].slice(0, 60).join("");
  return slug || "untitled";
}

/** A free "<slug>.md" name given the names already taken. */
export function freeName(taken: Set<string>, slug: string, current?: string): string {
  for (let n = 1; ; n++) {
    const name = n === 1 ? `${slug}.md` : `${slug}-${n}.md`;
    if (name === current || !taken.has(name)) return name;
  }
}

// --------------------------------------------------------- body editing

/** Normalise before writing: hidden blocks (diagram sources, archived
 *  links) at the very end, one trailing newline. */
export function normalise(md: string): string {
  return renumberFigures(sourcesToEnd(orderReferences(md.replace(/\r\n/g, "\n")))).trimEnd() + "\n";
}

const REFS_TAIL = /(?:^|\n\n)((?:\[\^[^\]\s]+\]:[^\n]*(?:\n(?![\n[])[^\n]*)*(?:\n\n|\n(?=\[\^)|$))+)$/;

/** The reference list at the end in the order of first citation, as
 *  footnotes are numbered (entries never cited keep their place, last). */
export function orderReferences(md: string): string {
  const hidden = md.match(/^<!--\s*simplesaurus:(?:diagram|archive|layout|not-claims|attachments)\s[\s\S]*?-->/gm) ?? [];
  const body = stripSources(md).trimEnd();
  const tail = REFS_TAIL.exec(body);
  if (!tail) return md;
  const main = body.slice(0, tail.index);
  const entries = tail[1].trim().split(/\n+(?=\[\^[^\]\s]+\]:)/).map((e) => e.trimEnd());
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
  const tail = /(?:^|\n\n)((?:\[\^[^\]\s]+\]:[^\n]*(?:\n(?![\n[])[^\n]*)*(?:\n\n|$))+)$/.exec(body);
  const main = tail ? body.slice(0, tail.index).trimEnd() : body;
  const refs = tail ? tail[1].trim() : "";
  return normalise([main, block.trim(), refs].filter(Boolean).join("\n\n") + "\n\n" + hiddenBlocks(md));
}

const HIDDEN = /^<!--\s*simplesaurus:(?:diagram|archive|layout|not-claims|attachments)\s[\s\S]*?-->/gm;
const hiddenBlocks = (md: string) => (md.match(HIDDEN) ?? []).join("\n\n");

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
export function notFound(md: string, phrase: string): Error {
  const words = phrase.trim().split(/\s+/);
  // Formatting characters between the words?
  const loose = new RegExp(words.map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s*_`~]+"));
  let hint = loose.exec(md)?.[0] ?? "";
  for (let n = words.length - 1; n >= 2 && !hint; n--) {
    const at = findPhrase(md, words.slice(0, n).join(" "));
    if (at >= 0) hint = md.slice(at, Math.min(md.length, at + phrase.length + 30)).split("\n")[0];
  }
  return new Error(
    `Couldn't find “${phrase}” in the document's text (code blocks and comments aren't searched; the text must match exactly, including Markdown such as **bold** or \`code\`).` +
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

export function addNote(md: string, phrase: string, note: string): string {
  const at = findPhrase(md, phrase);
  if (at < 0) throw notFound(md, phrase);
  const open = marker(md, at, `<!--note: ${enc(note.trim())}-->`);
  return md.slice(0, at) + open + phrase + "<!--/note-->" + md.slice(at + phrase.length);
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
  return [...md.matchAll(/^<!--\s*simplesaurus:diagram\s[\s\S]*?-->/gm)].flatMap((m) => {
    const src = parseComment(m[0]);
    if (!src) return [];
    const b = blocks.find((x) => hashArt(x[1]) === src.hash);
    const art = b ? b[1] : null;
    const fresh = art !== null && render(src.kind, src.source) === art;
    return [{ kind: src.kind, source: src.source, comment: m[0], block: b ? b[0] : null, art, outdated: !fresh && src.renderer < RENDERER, handEdited: art !== null && !fresh && src.renderer >= RENDERER }];
  });
}

/** Redraw diagrams from their sources: outdated ones always, hand-edited
 *  ones only with `force`. Returns the new text and what changed. */
export function redrawDiagrams(md: string, force = false): { md: string; redrawn: number; skipped: number } {
  let out = md;
  let redrawn = 0;
  let skipped = 0;
  for (const d of diagramsIn(md)) {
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

export function diagramBlock(kind: DiagramKind, source: string): { art: string; markdown: string } {
  const art = render(kind, source);
  if (!art) throw new Error("That source draws nothing: see `simplesaurus diagram --help` for the syntax");
  return { art, markdown: "```text\n" + art + "\n```\n\n" + makeComment(kind, art, source) };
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

export interface Citation {
  title?: string;
  authors: string[];
  container?: string;
  publisher?: string;
  date?: string;
  url: string;
  doi?: string;
  /** What kind of record, for internal ones: "Jira issue", "Confluence page". */
  kind?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const today = (d = new Date()) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;

/** A bibliography entry in the app's format:
 *  Author (Year). *Title*. Site. <url> (accessed D Mon YYYY) */
export function entryText(c: Citation, accessed = today()): string {
  const year = c.date?.match(/\d{4}/)?.[0];
  const who = referenceAuthors(c.authors) || c.publisher || repositoryOwner(c.url) || c.container || "";
  const title = c.title ? `*${c.title.replace(/\*/g, "\\*")}*${c.kind ? ` [${c.kind}]` : ""}. ` : "";
  // No author: the title takes its place, as in APA ("*Title*. (2026). Site.").
  const titleFirst = !who && !!title;
  let out = titleFirst ? title : who ? `${who} ` : "";
  out += year ? `(${year}). ` : who || titleFirst ? "(n.d.). " : "";
  if (!titleFirst) out += title;
  const site = c.container && c.container !== who ? c.container : c.publisher && c.publisher !== who ? c.publisher : !who ? siteName(c.url) : "";
  if (site) out += `${site}. `;
  out += `<${c.doi ? `https://doi.org/${c.doi}` : c.url}> (accessed ${accessed})`;
  return out;
}

/** Bibliography entries in the document: key -> entry text. */
export function entries(md: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of stripSources(md).matchAll(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm)) out.set(m[1], m[2]);
  return out;
}

/** The key of the entry that already cites `source` (a URL or DOI), if any. */
export function citedKey(md: string, source: string): string | null {
  const norm = sourceIdentity;
  const want = norm(source);
  for (const [key, text] of entries(md)) {
    for (const m of text.matchAll(/<([^>]+)>|(https?:\/\/\S+|10\.\d{4,}\/\S+)/g)) {
      if (norm((m[1] ?? m[2]).replace(/[).,;]+$/, "")) === want) return key;
    }
  }
  return null;
}

export function keyForUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "").split(".").slice(0, -1).join("-");
    const slug = u.pathname.split("/").filter(Boolean).pop()?.replace(/\.\w+$/, "") ?? "";
    return slug && slug.length <= 24 ? `${host}-${slug}` : host;
  } catch {
    return url.startsWith("10.") ? "doi" : "ref";
  }
}

/** A key not yet used in the document: base, base-2, … */
export function freeKey(md: string, base: string): string {
  const clean = base.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "ref";
  const used = new Set([...md.matchAll(/\[\^([^\]\s]+)\]/g)].map((m) => m[1]));
  for (let n = 1; ; n++) {
    const key = n === 1 ? clean : `${clean}-${n}`;
    if (!used.has(key)) return key;
  }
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

// --------------------------------------------------------- archived links

const ARCHIVE = /<!--\s*simplesaurus:archive\n([\s\S]*?)\n?-->/;

export function archiveMap(md: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of ARCHIVE.exec(md)?.[1].split("\n") ?? []) {
    const [o, c] = line.trim().split(/\s+/);
    if (o && c) map.set(o, c);
  }
  return map;
}

export function setArchive(md: string, url: string, copy: string): string {
  const map = archiveMap(md).set(url, copy);
  const block = `<!-- simplesaurus:archive\n${[...map].map(([o, c]) => `${o} ${c}`).join("\n")}\n-->`;
  const without = md.replace(ARCHIVE, "");
  return normalise(`${without.trimEnd()}\n\n${block}\n`);
}

// ---------------------------------------------------------------- export

/** Clean Markdown for other tools: no Simplesaurus metadata, pending
 *  suggestions not applied, in-text citations written out in `style`. */
export function exportMarkdown(md: string, style: CitationStyle): string {
  let out = md;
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
  return stripFigures(stripReview(stripSources(out))).replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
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
  const inProse = (i: number) => ranges.some(([a, b]) => i >= a && i < b);
  for (const m of body.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)) {
    if (!inProse(m.index!)) continue;
    out.push({ level: m[1].length, text: m[2].replace(/​?<!--.*?-->/g, "").trim(), start: m.index!, bodyStart: m.index! + m[0].length, end: body.length });
  }
  // Bibliography entries at the end belong to no section.
  const refs = /(?:^|\n\n)((?:\[\^[^\]\s]+\]:[^\n]*(?:\n(?![\n[])[^\n]*)*(?:\n\n|$))+)$/.exec(body.trimEnd());
  const bodyEnd = refs ? refs.index : body.trimEnd().length;
  out.forEach((h, i) => {
    const next = out.slice(i + 1).find((n) => n.level <= h.level);
    h.end = Math.min(next ? next.start : bodyEnd, bodyEnd);
  });
  return out;
}

export function findHeading(md: string, name: string): Heading {
  const want = name.replace(/^#+\s*/, "").trim().toLowerCase();
  const hs = headings(md);
  const exact = hs.filter((h) => h.text.toLowerCase() === want);
  const found = exact.length ? exact : hs.filter((h) => h.text.toLowerCase().startsWith(want));
  if (found.length === 1) return found[0];
  const list = hs.map((h) => `${"#".repeat(h.level)} ${h.text}`).join("\n  ");
  throw new Error(found.length ? `“${name}” matches ${found.length} headings; use the full heading text:\n  ${list}` : `no heading “${name}”. Headings:\n  ${list}`);
}

/** The outline: one line per heading, indented, with its word count. */
export function outline(md: string): string {
  const body = stripSources(md);
  return headings(md)
    .map((h) => {
      const own = body.slice(h.bodyStart, headings(md).find((n) => n.start > h.start)?.start ?? h.end);
      const words = stripReview(own).split(/\s+/).filter((w) => /\w/.test(w)).length;
      return `${"  ".repeat(h.level - 1)}${"#".repeat(h.level)} ${h.text}  (${words} words)`;
    })
    .join("\n");
}

export function readSection(md: string, name: string): string {
  const h = findHeading(md, name);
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

export function writeSection(md: string, name: string, content: string, mode: "replace" | "append"): string {
  const h = findHeading(md, name);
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

/** Mark the sentence containing `text` as not a claim (see claims.ts). */
export function markNotClaim(md: string, text: string): { md: string; sentence: string } {
  const found = claimsInMarkdown(md).find((c) => c.text.includes(text.trim()));
  if (!found) throw new Error(`No flagged claim contains “${text}” (simplesaurus check lists them).`);
  const keys = notClaims(md).add(claimKey(found.text));
  const without = md.replace(NOT_CLAIMS, "").trimEnd();
  return { md: normalise(`${without}\n\n${notClaimsBlock(keys)}\n`), sentence: found.text };
}

export interface Problem { kind: string; detail: string }

/** Everything that keeps a document from being finished. `templates` are
 *  the library's template texts: lines copied from them unchanged are
 *  guidance that was meant to be replaced. */
export function checkDocument(md: string, templates: string[] = [], diagramsOk: (src: string) => string[] = () => []): Problem[] {
  const problems: Problem[] = [];
  const body = stripReview(stripSources(md));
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

  for (const h of headings(md)) {
    const inner = stripReview(stripSources(md).slice(h.bodyStart, h.end)).trim();
    const sub = headings(md).some((n) => n.start > h.start && n.start < h.end);
    if (!inner && !sub) problems.push({ kind: "empty section", detail: `“${h.text}” has nothing under it.` });
    // Only the section's own text, up to its first subsection: an item is
    // reported once, under the heading it sits under.
    const firstSub = headings(md).find((n) => n.start > h.start && n.start < h.end);
    const own = firstSub ? stripReview(stripSources(md).slice(h.bodyStart, firstSub.start)) : inner;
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
    for (const m of text.matchAll(/<([^>]+)>|(https?:\/\/\S+|10\.\d{4,}\/\S+)/g)) {
      const raw = (m[1] ?? m[2]).replace(/[).,;]+$/, "");
      if (raw.includes("web.archive.org")) continue;
      const id = sourceIdentity(raw);
      const first = seen.get(id);
      if (first && first !== key) problems.push({ kind: "duplicate citation", detail: `[^${first}] and [^${key}] are the same source (${raw}): cite one key and remove the other entry.` });
      else seen.set(id, key);
      break;
    }
  }

  // Diagrams: every source must still draw its art, and draw it fully.
  for (const f of figureProblems(md)) problems.push({ kind: "figure", detail: f });

  // Claims that may need a source (claims.ts): rules, so some are wrong;
  // `simplesaurus not-claim` records a sentence that isn't one.
  for (const c of claimsInMarkdown(md)) problems.push({ kind: "unsourced claim", detail: `“${c.text}” ${c.reasons.map((r) => r.why).join(" ")} (Not a claim? simplesaurus not-claim <doc> "${c.text.slice(0, 40)}")` });
  for (const d of diagramsIn(md)) {
    for (const w of diagramsOk(`${d.kind}\n${d.source}`)) problems.push({ kind: "diagram", detail: w });
    if (d.art === null) problems.push({ kind: "diagram", detail: `A ${d.kind} diagram's drawing is missing (its source is still in the file); redraw it with simplesaurus diagram --redraw.` });
    else if (d.handEdited) problems.push({ kind: "diagram", detail: `A ${d.kind} diagram was edited by hand, so its drawing no longer matches its source. Redraw it from the source (simplesaurus diagram --redraw <doc> --force), or make it plain text in the app.` });
  }
  return problems;
}
