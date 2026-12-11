// Suggestions and notes in the file, written for people: each one is a
// short quote after the paragraph (or list, or table) it is about, saying
// in words what to change. The text itself is left as it was.
//
//   Redis is fast and cheap. It handles 40k req/s.
//
//   > **Suggested edit:** “fast and cheap” → “fast, but costs more at scale”
//
//   > **Suggested edit:** delete “ It handles 40k req/s.”
//
//   > **Suggested edit:** after “Redis is fast” add “ in memory”
//
//   > **Note on “40k req/s”:** Source? The test only measured reads.
//
// Every Markdown viewer shows these as quotes, and anyone can act on one
// by hand: make the change, delete the quote. Simplesaurus finds the quoted
// words in the paragraph above and shows them as tracked changes and notes
// in the margin, as before; quoted words are made long enough to be found
// once only.
//
// Inside, the app and the command still work on the inline comment form
// (model.ts, the form files had before 1 December 2026):
//
//   Redis is <!--del-->fast and cheap<!--/del--><!--add: fast, but costs more at scale-->.
//
// `reviewIn` turns a file into that form, `reviewOut` back. A suggestion
// whose words can't be found (the paragraph was changed since) stays a
// quote, as ordinary text; one that can't be written this way (its words
// hold curly quotes) stays in the comment form.
//
// Code blocks have them too: the quote comes after the block, and the code
// in the file is as it was. Inside a code block the inline form's markers
// each have an invisible U+2060 before them (format.ts, WJ), and a
// "<!--del-->" without one is the code's own text.

import { WJ, ZWSP, dec, enc } from "./format";

/** A review quote's first line. */
// (The words in brackets, if any: where a note's words are, when they are
// in the paragraph more than once: "(in “words …”)", starting with them.)
const HEAD = /^>[ \t]*\*\*(Suggested edit|Note on “([\s\S]*?)”)(?: \(([^)\n]*)\))?:\*\*[ \t]*/;

// ------------------------------------------------------------- blocks

interface Block {
  start: number;
  end: number;
  text: string;
}

/** The file's blocks: runs of non-blank lines, a fenced code block whole. */
function blocks(md: string): Block[] {
  const out: Block[] = [];
  const lines = md.split("\n");
  let at = 0;
  let cur: Block | null = null;
  let fence: string | null = null;
  for (const line of lines) {
    const end = at + line.length;
    const f = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()) fence = null;
    } else if (f) fence = f;
    if (!line.trim() && !fence) {
      if (cur) out.push(cur), (cur = null);
    } else if (cur) {
      cur.end = end;
      cur.text = md.slice(cur.start, end);
    } else cur = { start: at, end, text: line };
    at = end + 1;
  }
  if (cur) out.push(cur);
  return out;
}

const isFenced = (b: Block) => /^[ \t]*(?:`{3,}|~{3,})/.test(b.text);
const isQuote = (b: Block) => HEAD.test(b.text) && b.text.split("\n").every((l) => /^>/.test(l));
const LIST = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]/;

/** Blocks grouped as a reader sees them: a list's items (and what is
 *  indented under them) are one group, so a quote never splits a list. */
function groups(md: string): Block[] {
  const out: Block[] = [];
  for (const b of blocks(md)) {
    const prev = out.at(-1);
    if (prev && !isQuote(b) && !isQuote(prev) && LIST.test(prev.text) && (LIST.test(b.text) || /^[ \t]{2,}\S/.test(b.text))) {
      prev.end = b.end;
      prev.text = md.slice(prev.start, b.end);
    } else out.push({ ...b });
  }
  return out;
}

/** Is the line holding `at` a line of code: inside a fenced block of
 *  `text`, not one of its fence lines? */
function codeLines(text: string): (at: number) => boolean {
  if (!/^[ \t]*(?:`{3,}|~{3,})/m.test(text)) return () => false;
  const ranges: [number, number][] = [];
  let at = 0;
  let fence: string | null = null;
  for (const line of text.split("\n")) {
    const f = /^[ \t]*(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      if (f && f[0] === fence[0] && f.length >= fence.length && !line.trim().slice(f.length).trim()) fence = null;
      else ranges.push([at, at + line.length]);
    } else if (f) fence = f;
    at += line.length + 1;
  }
  return (pos) => ranges.some(([a, b]) => pos >= a && pos <= b);
}

// -------------------------------------------------------------- items

type Item =
  | { kind: "edit"; from: number; to: number; add: string }
  | { kind: "note"; from: number; to: number; note: string };

/** A group's text with the inline markers taken out (as it was before any
 *  suggestion: deletions still there, additions not), and the items. */
function unmark(text: string): { plain: string; items: Item[] } | null {
  const re = new RegExp(`([${ZWSP}${WJ}]?)<!--(add: ?[\\s\\S]*?|del|/del|note: ?[\\s\\S]*?|/note)-->`, "g");
  const inCode = codeLines(text);
  let plain = "";
  let at = 0;
  const items: Item[] = [];
  let del: number | null = null;
  const notes: { from: number; note: string }[] = [];
  let any = false;
  // A deletion just closed, with nothing after it yet: an addition there replaces it.
  let replacing = false;
  for (const m of text.matchAll(re)) {
    // In code, only a marker with U+2060 before it; outside, one without.
    if (inCode(m.index!) !== (m[1] === WJ)) continue;
    any = true;
    const between = text.slice(at, m.index);
    if (between) replacing = false;
    plain += between;
    at = m.index! + m[0].length;
    const v = m[2]!;
    const closesDel = v === "/del";
    if (v === "del") del = plain.length;
    else if (v === "/del") {
      items.push({ kind: "edit", from: del ?? plain.length, to: plain.length, add: "" });
      del = null;
    } else if (v.startsWith("add:")) {
      const add = dec(v.replace(/^add: ?/, ""));
      const last = items.at(-1);
      if (replacing && last?.kind === "edit") last.add = add;
      else items.push({ kind: "edit", from: plain.length, to: plain.length, add });
    } else if (v.startsWith("note:")) notes.push({ from: plain.length, note: dec(v.replace(/^note: ?/, "")).trim() });
    else if (v === "/note") {
      const n = notes.pop();
      if (n) items.push({ kind: "note", from: n.from, to: plain.length, note: n.note });
    }
    replacing = closesDel;
  }
  if (!any) return null;
  plain += text.slice(at);
  return { plain, items };
}

const count = (hay: string, needle: string) => {
  let n = 0;
  for (let i = hay.indexOf(needle); i >= 0 && needle; i = hay.indexOf(needle, i + 1)) n++;
  return n;
};

/** [from, to) widened a word at a time until its text is in `plain` once
 *  (and isn't empty). */
function unique(plain: string, from: number, to: number, grow: "both" | "left" | "right" = "both"): [number, number] {
  let [a, b] = [from, to];
  const left = () => {
    const f = floor(plain, a);
    if (a <= f) return;
    let i = a;
    while (i > f && /\s/.test(plain[i - 1])) i--;
    while (i > f && !/\s/.test(plain[i - 1])) i--;
    a = i;
  };
  const right = () => {
    let i = b;
    while (i < plain.length && /\s/.test(plain[i])) i++;
    while (i < plain.length && !/\s/.test(plain[i])) i++;
    b = i;
  };
  for (let guard = 0; guard < 200; guard++) {
    const s = plain.slice(a, b);
    if (s.trim() && count(plain, s) === 1) break;
    const was = [a, b];
    if (grow !== "right") left();
    if (grow !== "left") right();
    if (a === was[0] && b === was[1]) break;
  }
  return [a, b];
}

const q = (s: string) => `“${s}”`;

/** Where the words of the line holding `at` start: after a heading's #s,
 *  a list item's marker (and box), a quote's >. Quoted words never hold these. */
export const LINE_MARKUP = /^(?:#{1,6}[ \t]+|[ \t]*(?:[-*+]|\d+[.)])[ \t]+(?:\[[ xX]\][ \t]+)?|>[ \t]?)/;
function floor(plain: string, at: number): number {
  const start = plain.lastIndexOf("\n", at - 1) + 1;
  return start + (LINE_MARKUP.exec(plain.slice(start))?.[0].length ?? 0);
}

/** [from, to) out to whole words, for a reader: "fast| and cheap" → "fast and cheap". */
function words(plain: string, from: number, to: number): [number, number] {
  let [a, b] = [from, to];
  const f = floor(plain, a);
  if (a > f && (/\S/.test(plain[a - 1]) || /^\s/.test(plain.slice(a, b)))) {
    while (a > f && /\s/.test(plain[a - 1])) a--;
    while (a > f && /\S/.test(plain[a - 1])) a--;
  }
  if (b < plain.length && /\w/.test(plain[b]) && /\w/.test(plain[b - 1] ?? "")) while (b < plain.length && /\w/.test(plain[b])) b++;
  return [a, b];
}

/** The start of the three words (or fewer, at the start) before `at`. */
function wordsBefore(plain: string, at: number, n = 3): number {
  const f = floor(plain, at);
  let a = at;
  for (let k = 0; k < n && a > f; k++) {
    while (a > f && /\s/.test(plain[a - 1])) a--;
    while (a > f && /\S/.test(plain[a - 1])) a--;
  }
  return a;
}
const quoted = (s: string) => s.split("\n").join("\n> ");
const safe = (s: string) => !/[“”]/.test(s);

/** One item as a quote, or null when it can't be written as one. */
function quoteOf(plain: string, it: Item): string | null {
  if (it.kind === "note") {
    // A note on spaces alone can't be named in words: it stays inline,
    // where its place is kept exactly (widened, it would come back on
    // the words around it).
    const own = plain.slice(it.from, it.to);
    if (!own.trim() || !safe(own)) return null;
    if (count(plain, own) === 1) return quoted(`> **Note on ${q(own)}:** ${it.note}`);
    // Words that are there more than once: named with where they are, the
    // words from them on until those are there once. (Widened instead, the
    // note would come back on more words than it was on.)
    const [, b] = unique(plain, it.from, it.to, "right");
    const where = plain.slice(it.from, b);
    if (!safe(where) || /[()\n]/.test(where) || count(plain, where) !== 1) return null;
    return quoted(`> **Note on ${q(own)} (in ${q(where)}):** ${it.note}`);
  }
  if (!safe(it.add)) return null;
  // Spaces both sides share at either end aren't part of the change.
  it = { ...it };
  while (it.to > it.from && it.add && /\s/.test(plain[it.to - 1]) && it.add.endsWith(plain[it.to - 1])) (it.add = it.add.slice(0, -1)), it.to--;
  while (it.to > it.from && it.add && /\s/.test(plain[it.from]) && it.add.startsWith(plain[it.from])) (it.add = it.add.slice(1)), it.from++;
  const old = plain.slice(it.from, it.to);
  if (it.from === it.to) {
    // An insertion: after the words before it, or before those after it.
    if (it.from > 0) {
      const [a] = unique(plain, Math.min(wordsBefore(plain, it.from), it.from), it.from, "left");
      const anchor = plain.slice(a, it.from);
      if (anchor.trim() && safe(anchor) && count(plain, anchor) === 1) return quoted(`> **Suggested edit:** after ${q(anchor)} add ${q(it.add)}`);
    }
    const [, b] = unique(plain, it.to, it.to, "right");
    const anchor = plain.slice(it.to, b);
    if (!anchor.trim() || !safe(anchor) || count(plain, anchor) !== 1) return null;
    return quoted(`> **Suggested edit:** before ${q(anchor)} add ${q(it.add)}`);
  }
  if (!safe(old)) return null;
  if (!it.add && old.trim() && count(plain, old) === 1) return quoted(`> **Suggested edit:** delete ${q(old)}`);
  // A replacement: whole words, with more around them until found once.
  const [a, b] = unique(plain, ...words(plain, it.from, it.to));
  const whole = plain.slice(a, b);
  if (!safe(whole) || count(plain, whole) !== 1) return null;
  return quoted(`> **Suggested edit:** ${q(whole)} → ${q(plain.slice(a, it.from) + it.add + plain.slice(it.to, b))}`);
}

// --------------------------------------------------------------- out

/** The file form: inline markers written as quotes after their group
 *  (any that can't be stay inline). Run when a file is written. */
export function reviewOut(md: string): string {
  if (!/<!--(?:add:|del-->|note:)/.test(md)) return md;
  let out = "";
  let at = 0;
  for (const g of groups(md)) {
    const u = unmark(g.text);
    if (!u) continue;
    const quotes: string[] = [];
    const kept: Item[] = [];
    for (const it of u.items) {
      const qt = quoteOf(u.plain, it);
      if (qt) quotes.push(qt);
      else kept.push(it);
    }
    if (!quotes.length) continue;
    out += md.slice(at, g.start) + (kept.length ? mark(u.plain, kept) : u.plain) + "\n\n" + quotes.join("\n\n");
    at = g.end;
  }
  return out + md.slice(at);
}

// ---------------------------------------------------------------- in

/** Where `words` are in `plain`: only if they are there exactly once.
 *  Twice is ambiguous, and a suggestion is never put on a guess. */
function once(plain: string, words: string): number {
  const at = words ? plain.indexOf(words) : -1;
  return at >= 0 && plain.indexOf(words, at + 1) < 0 ? at : -1;
}

/** One quote's item, found in `plain` (the group above it), or null when
 *  its words aren't there once only (it is then stale: left as a quote). */
function itemOf(plain: string, body: string): Item | null {
  const head = HEAD.exec(body);
  if (!head) return null;
  const rest = body.slice(head[0].length).trim();
  if (head[2] !== undefined) {
    const where = /^in “([\s\S]+)”$/.exec(head[3] ?? "")?.[1];
    if (where !== undefined) {
      // Its words start the words that say where they are.
      const from = where.startsWith(head[2]) ? once(plain, where) : -1;
      return from < 0 ? null : { kind: "note", from, to: from + head[2].length, note: rest };
    }
    const from = once(plain, head[2]);
    return from < 0 ? null : { kind: "note", from, to: from + head[2].length, note: rest };
  }
  let m: RegExpExecArray | null;
  if ((m = /^delete “([\s\S]+)”$/.exec(rest))) {
    const from = once(plain, m[1]);
    return from < 0 ? null : { kind: "edit", from, to: from + m[1].length, add: "" };
  }
  if ((m = /^(after|before) “([\s\S]+?)” add “([\s\S]*)”$/.exec(rest))) {
    const from = once(plain, m[2]);
    if (from < 0) return null;
    const point = m[1] === "after" ? from + m[2].length : from;
    return { kind: "edit", from: point, to: point, add: m[3] };
  }
  if ((m = /^“([\s\S]+?)” → “([\s\S]*)”$/.exec(rest))) {
    const [old, next] = [m[1], m[2]];
    const from = once(plain, old);
    if (from < 0) return null;
    // Only the part that differs is marked, as in the app.
    let p = 0;
    while (p < old.length && p < next.length && old[p] === next[p]) p++;
    let s = 0;
    while (s < old.length - p && s < next.length - p && old[old.length - 1 - s] === next[next.length - 1 - s]) s++;
    return { kind: "edit", from: from + p, to: from + old.length - s, add: next.slice(p, next.length - s) };
  }
  return null;
}

/** `plain` with these items as inline markers. */
function mark(plain: string, items: Item[]): string {
  // Each marker at its place; where several meet, closing ones first.
  const at: { pos: number; rank: number; text: string }[] = [];
  const inCode = codeLines(plain);
  for (const it of items) {
    if (it.kind === "note") {
      at.push({ pos: it.from, rank: 3, text: `<!--note: ${enc(it.note)}-->` }, { pos: it.to, rank: 2, text: "<!--/note-->" });
    } else {
      if (it.to > it.from) at.push({ pos: it.from, rank: 4, text: "<!--del-->" }, { pos: it.to, rank: 0, text: "<!--/del-->" });
      if (it.add) at.push({ pos: it.to, rank: 1, text: `<!--add: ${enc(it.add, inCode(it.to))}-->` });
    }
  }
  at.sort((a, b) => a.pos - b.pos || a.rank - b.rank);
  let out = "";
  let last = 0;
  for (const m of at) {
    out += plain.slice(last, m.pos);
    last = m.pos;
    if (inCode(m.pos)) {
      out += WJ + m.text;
      continue;
    }
    // A line must not start with a comment (model.ts).
    if (m.pos === 0 || plain[m.pos - 1] === "\n") if (!out.endsWith(ZWSP) && !/-->$/.test(out)) out += ZWSP;
    out += m.text;
  }
  return out + plain.slice(last);
}

/** The inline form the app and the command work on: each quote found in
 *  the group above it becomes inline markers there. Run when a file is read. */
export function reviewIn(md: string): string {
  if (!/^>[ \t]*\*\*(?:Suggested edit|Note on “)/m.test(md)) return md;
  const gs = groups(md);
  let out = "";
  let at = 0;
  for (let i = 0; i < gs.length; i++) {
    // (Code is never marked inline: a comment there would be code. A note
    // on words in a code block stays the quote under it: `codeNotes`.)
    const g = gs[i];
    if (!g || isQuote(g) || isFenced(g)) continue;
    // The group may hold inline markers already (the ones `reviewOut`
    // couldn't write as quotes). A quote's words are looked for in the text
    // without them, as they were chosen: a marker in the middle of the
    // words would otherwise hide them, and the quote be left as text.
    const inline = unmark(g.text);
    const plain = inline?.plain ?? g.text;
    // The quotes straight after this group.
    let j = i + 1;
    const items: Item[] = [];
    const used: Block[] = [];
    for (; j < gs.length && isQuote(gs[j]); j++) {
      const body = gs[j].text
        .split("\n")
        .map((l) => l.replace(/^>[ \t]?/, ""))
        .join("\n");
      const it = itemOf(plain, `> ${body}`);
      if (it) items.push(it), used.push(gs[j]);
    }
    if (!items.length) continue;
    out += md.slice(at, gs[i].start) + mark(plain, [...(inline?.items ?? []), ...items]);
    at = gs[i].end;
    // The quotes found go; any not found stay, as text.
    for (const b of gs.slice(i + 1, j)) {
      if (used.includes(b)) {
        at = b.end;
        continue;
      }
      out += md.slice(at, b.start) + b.text;
      at = b.end;
    }
    i = j - 1;
  }
  return (out + md.slice(at)).replace(/\n{3,}/g, "\n\n");
}

// ------------------------------------------------------ notes on code

/** A note on words in a code block: the quote under the block, in the
 *  file and in the inline form alike. */
export interface CodeNote {
  /** The quote, in `md`. */
  from: number;
  to: number;
  on: string;
  note: string;
}

/** A fenced block's lines between its fences. */
const inside = (b: Block) => b.text.split("\n").slice(1, -1).join("\n");

/** Each code block with the review quotes straight after it. */
function codeBlocks(md: string): { block: Block; quotes: Block[] }[] {
  const out: { block: Block; quotes: Block[] }[] = [];
  let cur: { block: Block; quotes: Block[] } | null = null;
  for (const g of groups(md)) {
    if (isFenced(g)) out.push((cur = { block: g, quotes: [] }));
    else if (cur && isQuote(g)) cur.quotes.push(g);
    else cur = null;
  }
  return out;
}

/** The notes on code in `md`: the note quotes after a code block whose
 *  words are in that block. */
export function codeNotes(md: string): CodeNote[] {
  if (!/^>[ \t]*\*\*Note on “/m.test(md)) return [];
  const out: CodeNote[] = [];
  for (const { block, quotes } of codeBlocks(md)) {
    const code = inside(block);
    for (const quote of quotes) {
      const body = quote.text
        .split("\n")
        .map((l) => l.replace(/^>[ \t]?/, ""))
        .join("\n");
      const head = HEAD.exec(`> ${body}`);
      if (head?.[2] && code.includes(head[2])) out.push({ from: quote.start, to: quote.end, on: head[2], note: `> ${body}`.slice(head[0].length).trim() });
    }
  }
  return out;
}

/** `md` with a note on `phrase`, words of one line in a code block: a quote
 *  under the first block that has them. null when no block does (or the
 *  words can't be quoted: they hold curly quotes, or run over lines). */
export function addCodeNote(md: string, phrase: string, note: string): string | null {
  if (!phrase.trim() || !safe(phrase) || phrase.includes("\n")) return null;
  for (const { block, quotes } of codeBlocks(md)) {
    if (!inside(block).includes(phrase)) continue;
    // After the notes already under it.
    const end = (quotes.at(-1) ?? block).end;
    return md.slice(0, end) + "\n\n" + quoted(`> **Note on ${q(phrase)}:** ${note.trim()}`) + md.slice(end);
  }
  return null;
}

/** A review quote, anywhere in a file (stale ones are those `reviewIn` leaves). */
export const REVIEW_QUOTE = /^>[ \t]*\*\*(?:Suggested edit|Note on “[^\n]*?”)(?: \([^)\n]*\))?:\*\*/m;

/** The review quotes left after reading a file: their words aren't in the
 *  paragraph above them, or are there more than once. Their first lines. */
export function staleReviews(md: string): string[] {
  const inline = reviewIn(md);
  const onCode = new Set(codeNotes(inline).map((n) => n.from));
  return groups(inline)
    .filter((b) => isQuote(b) && !onCode.has(b.start))
    .map((b) => b.text.split("\n")[0].replace(/^>[ \t]*/, ""));
}

/** The file without review quotes (the text as it was before them). */
export function stripReviewQuotes(md: string): string {
  if (!/^>[ \t]*\*\*(?:Suggested edit|Note on “)/m.test(md)) return md;
  let out = "";
  let at = 0;
  for (const g of groups(md)) {
    if (!isQuote(g)) continue;
    out += md.slice(at, g.start).replace(/\n+$/, "\n");
    at = g.end;
  }
  // After a quote that ends the file, only the newline the text had.
  const tail = md.slice(at);
  const whole = /\S/.test(tail) ? out + tail : out.replace(/\n+$/, "") + (md.endsWith("\n") ? "\n" : "");
  return whole.replace(/^\n+/, "").replace(/\n{3,}/g, "\n\n");
}

/** Inline text with each replacement reduced to the part that differs, as
 *  `reviewIn` reads them: "<!--del-->B's <!--/del--><!--add: A's -->" is
 *  "<!--del-->B<!--/del--><!--add: A-->'s ". For finding text written in
 *  the inline form (a sync's merge) in a file read back. */
export function smallestChanges(s: string): string {
  // The deleted text stops at its own "<!--/del-->": a deletion with no
  // insertion after it must not be read, with everything up to the next
  // replacement, as that replacement's deleted text (both then came back
  // changed, in a document where a clash was resolved).
  return s.replace(new RegExp(`<!--del-->((?:(?!<!--/del-->)[\\s\\S])*)<!--/del-->[${ZWSP}${WJ}]?<!--add: ?([\\s\\S]*?)-->`, "g"), (whole, x: string, yEnc: string) => {
    const y = dec(yEnc);
    let p = 0;
    while (p < x.length && p < y.length && x[p] === y[p]) p++;
    let s2 = 0;
    while (s2 < x.length - p && s2 < y.length - p && x[x.length - 1 - s2] === y[y.length - 1 - s2]) s2++;
    if (!p && !s2) return whole;
    const [dx, dy] = [x.slice(p, x.length - s2), y.slice(p, y.length - s2)];
    const mid = (dx ? `<!--del-->${dx}<!--/del-->` : "") + (dy ? `<!--add: ${enc(dy)}-->` : "");
    return x.slice(0, p) + mid + x.slice(x.length - s2);
  });
}
