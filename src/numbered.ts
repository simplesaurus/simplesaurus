// Numbered tables, equations and theorem-like paragraphs, and references to
// them: the same form figures have (figures.ts), for three more kinds.
// Shared by the app and the `simplesaurus` command; no editor code here.
//
// In the file, the body is plain Markdown that reads correctly anywhere:
//
//   *Table 1.* Latency by cache size.          a caption, above its table
//
//   | Size | p50 |
//   | --- | --- |
//
//   $$                                          a numbered equation
//   E = mc^2 \tag{1}
//   $$
//
//   **Theorem 1 (Pythagoras).** In a right triangle, …
//
// and in the text a link to each: "[Table 1](#tbl-latency)",
// "[Equation 1](#eq-emc2)", "[Theorem 1](#thm-pythagoras)". What only
// Simplesaurus needs, the id a reference points at, is a hidden line at the
// end of the file (format/meta.ts), tied to what it describes by a hash of
// its words (figures.ts captionKey, tieFigures):
//
//   <!-- simplesaurus:table tbl-latency 3f9a1c07 -->
//   <!-- simplesaurus:equation eq-emc2 0b44e2d1 -->
//   <!-- simplesaurus:theorem thm-pythagoras 77aa0142 -->
//
// Something labelled with no line yet (typed by hand, or in another editor)
// is given one on the next save, so writing "*Table 1.* …" is all it takes.
// Numbers follow the order in the document, each kind counting for itself
// (and each word of the theorem kind: Theorem 1, Lemma 1, Definition 1),
// and are rewritten on every save. A reference to something that is gone
// reads "Table ?".

import { REF_RE as FIGURE_REF, blocksOf, fnv, tieFigures, type Block, type FigureEntry } from "./figures";
import { mapProse, matchProse } from "./format/prose";

export type Kind = "table" | "equation" | "theorem";
export const KINDS: Kind[] = ["table", "equation", "theorem"];
/** What an id of each kind starts with. */
export const PREFIX: Record<Kind, string> = { table: "tbl", equation: "eq", theorem: "thm" };
/** The words a theorem-like paragraph can start with. A proof has no number. */
export const THEOREM_WORDS = ["Theorem", "Lemma", "Proposition", "Corollary", "Definition", "Example", "Remark"] as const;
/** Every word a reference can start with. */
export const WORDS = ["Table", "Equation", ...THEOREM_WORDS] as const;
const WORD_ALT = WORDS.join("|");
const THEOREM_ALT = THEOREM_WORDS.join("|");

export const kindOfWord = (word: string): Kind => (word === "Table" ? "table" : word === "Equation" ? "equation" : "theorem");
export const kindOfId = (id: string): Kind | null => KINDS.find((k) => id.startsWith(`${PREFIX[k]}-`)) ?? null;

/** A table's caption: "*Table 2.*" at the start of a paragraph. */
const TABLE_LABEL = /^([*_])Table (\d+|\?)\.\1/;
/** A theorem-like paragraph: "**Lemma 2.**" or "**Lemma 2 (Zorn).**". */
const THEOREM_LABEL = new RegExp(`^(\\*\\*|__)(${THEOREM_ALT}) (\\d+|\\?)( \\([^)\\n]*\\))?\\.\\1`);
/** An equation's number, in its TeX. */
export const TAG = /\\tag\{\s*(\d+|\?)\s*\}/;
/** A maths block: a line of `$$`, the TeX, a line of `$$` (format/maths.ts). */
const MATH_BLOCK = /^\${2,}[ \t]*\n([\s\S]*?)\n\${2,}[ \t]*$/;

/** A reference in the text: "[Table 2](#tbl-latency)". */
export const REF_RE = new RegExp(`\\[(${WORD_ALT})\\s+(\\d+|\\?)\\]\\(#((?:tbl|eq|thm)-[a-z0-9-]+)\\)`, "g");
/** What an author (or agent) writes to refer to one; becomes a reference. */
export const PLACEHOLDER_RE = /\[\[(tbl|eq|thm):\s*((?:tbl|eq|thm)-)?([a-z0-9-]+)\s*\]\]/g;
export const numberedRef = (word: string, n: number | string, id: string) => `[${word} ${n}](#${id})`;

const ENTRY_RE = /^<!--\s*simplesaurus:(table|equation|theorem)\s+([a-z0-9][a-z0-9-]*)(?:\s+([0-9a-f]{8}))?\s*-->$/;
export const entryLine = (kind: Kind, id: string, key: string) => `<!-- simplesaurus:${kind} ${id} ${key} -->`;

export interface Entry { kind: Kind; id: string; key: string | null }
export function parseEntry(line: string): Entry | null {
  const m = ENTRY_RE.exec(line.trim());
  return m ? { kind: m[1] as Kind, id: m[2], key: m[3] ?? null } : null;
}

/** The key of some text as a reader sees it: a hash of its letters and digits. */
export const keyOf = (plain: string): string => fnv(plain.normalize("NFC").toLowerCase().replace(/[^\p{L}\p{N}]/gu, ""));

/** A paragraph's Markdown as a reader sees it: no comments, citations,
 *  references, link targets or tags. */
export function plain(md: string): string {
  return md
    .replace(REF_RE, "")
    .replace(FIGURE_REF, "")
    // (Inline maths isn't text in the editor, so it doesn't count here.)
    .replace(/\$(?!\s)[^$\n]*?(?<!\s)\$(?!\d)/g, "")
    .replace(PLACEHOLDER_RE, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[\^[^\]\s]+\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "");
}

/** The key of an equation's TeX: its number and spacing don't count. */
export const texKey = (tex: string): string => fnv(tex.replace(TAG, "").replace(/\s+/g, ""));

/** Something labelled in the file: a caption, a tagged equation, a theorem. */
export interface Labelled {
  kind: Kind;
  /** "Table", "Equation", "Lemma", … */
  word: string;
  /** Its block in the file. */
  at: number;
  end: number;
  /** Where its number is written, and what is written there. */
  numberAt: number;
  numberEnd: number;
  written: string;
  key: string;
  /** Its words after the label, for menus ("Latency by cache size"). */
  text: string;
}

function labelledIn(b: Block): Labelled | null {
  if (b.kind !== "para") return null;
  let m = TABLE_LABEL.exec(b.text);
  if (m) {
    const numberAt = b.at + 1 + "Table ".length;
    const text = b.text.slice(m[0].length).split("\n")[0].trim();
    return { kind: "table", word: "Table", at: b.at, end: b.end, numberAt, numberEnd: numberAt + m[2].length, written: m[2], key: keyOf(plain(text)), text: plain(text).trim() };
  }
  m = THEOREM_LABEL.exec(b.text);
  if (m) {
    const numberAt = b.at + m[1].length + m[2].length + 1;
    const body = b.text.slice(m[0].length);
    const name = (m[4] ?? "").trim().replace(/^\(|\)$/g, "");
    return { kind: "theorem", word: m[2], at: b.at, end: b.end, numberAt, numberEnd: numberAt + m[3].length, written: m[3], key: keyOf(name + plain(body)), text: name || plain(body).trim().slice(0, 70) };
  }
  const math = MATH_BLOCK.exec(b.text);
  const tag = math ? TAG.exec(math[1]) : null;
  if (math && tag) {
    const inner = b.at + b.text.indexOf("\n") + 1;
    const numberAt = inner + tag.index + tag[0].indexOf(tag[1], 5);
    return { kind: "equation", word: "Equation", at: b.at, end: b.end, numberAt, numberEnd: numberAt + tag[1].length, written: tag[1], key: texKey(math[1]), text: math[1].replace(TAG, "").replace(/\s+/g, " ").trim().slice(0, 70) };
  }
  return null;
}

export interface Numbered extends Labelled {
  id: string;
  number: number;
}

export interface NumberedFile {
  /** Everything labelled and tied to a line, in the document's order. */
  items: Numbered[];
  /** Labelled, with no line yet: given one on the next save. */
  loose: Labelled[];
  /** Lines tied to nothing: what they described is gone, or was changed
   *  elsewhere past recognising. */
  orphans: (Entry & { at: number; comment: string })[];
  entries: (Entry & { at: number; comment: string })[];
}

/** Everything numbered in a file: each line tied to what it describes. */
export function readNumbered(md: string): NumberedFile {
  const blocks = blocksOf(md);
  const labelled: Labelled[] = [];
  const entries: NumberedFile["entries"] = [];
  for (const b of blocks) {
    if (b.kind === "comment") {
      const e = parseEntry(b.text);
      if (e) entries.push({ ...e, at: b.at, comment: b.text.trim() });
    } else {
      const l = labelledIn(b);
      if (l) labelled.push(l);
    }
  }
  const items: Numbered[] = [];
  const loose: Labelled[] = [];
  const orphans: NumberedFile["orphans"] = [];
  for (const kind of KINDS) {
    const es = entries.filter((e) => e.kind === kind);
    const ls = labelled.filter((l) => l.kind === kind);
    // The figures' rules (figures.ts tieFigures): by key, then by place.
    const asFigure = (e: Entry): FigureEntry => ({ id: e.id, key: e.key ?? "00000000", source: "", adapted: false, original: "", diagram: true });
    const tie = tieFigures(es.map(asFigure), ls.map((l) => ({ key: l.key, above: { code: true as const } })));
    const tied = new Map<number, Entry>();
    es.forEach((e, i) => (tie[i] === null ? orphans.push(e) : tied.set(tie[i]!, e)));
    const count = new Map<string, number>();
    ls.forEach((l, j) => {
      const e = tied.get(j);
      if (!e) return void loose.push(l);
      const n = (count.get(l.word) ?? 0) + 1;
      count.set(l.word, n);
      items.push({ ...l, id: e.id, number: n });
    });
  }
  items.sort((a, b) => a.at - b.at);
  loose.sort((a, b) => a.at - b.at);
  return { items, loose, orphans, entries };
}

/** A short id from some words: "Latency by cache size" -> "tbl-latency-cache-size". */
export function numberedId(kind: Kind, words: string, taken: string[]): string {
  const w = words.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((x) => x.length > 2).slice(0, 3);
  const base = `${PREFIX[kind]}-${w.join("-") || kind}`;
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** The file with a line for everything labelled, each keyed by what it
 *  describes as it is now; a line whose table, equation or theorem is gone
 *  goes too. Run on every save, before the hidden lines move to the end. */
export function tieNumbered(md: string): string {
  if (!/\*Table |_Table |\\tag\{|simplesaurus:(?:table|equation|theorem)|\*\*|__/.test(md)) return md;
  const { items, loose, orphans, entries } = readNumbered(md);
  if (!entries.length && !loose.length) return md;
  // Every hidden line of ours out, then one per labelled thing, in order.
  let body = "";
  let from = 0;
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    body += md.slice(from, e.at);
    from = e.at + e.comment.length;
  }
  body = (body + md.slice(from)).replace(/\n{3,}/g, "\n\n").trimEnd();
  const taken = entries.map((e) => e.id);
  const fresh = loose.map((l) => {
    const id = numberedId(l.kind, l.kind === "equation" ? "" : l.text, taken);
    taken.push(id);
    return { ...l, id };
  });
  const all = [...items, ...fresh].sort((a, b) => a.at - b.at);
  // A line tied to nothing is kept only while a reference still points at
  // it (it then reads "Table ?", and `check` says so): otherwise it is
  // what is left of something deleted.
  const referred = new Set(matchProse(md, REF_RE).map((m) => m[3]));
  const lines = [...all.map((x) => entryLine(x.kind, x.id, x.key)), ...orphans.filter((o) => referred.has(o.id)).map((o) => entryLine(o.kind, o.id, o.key ?? "00000000"))];
  return lines.length ? `${body}\n\n${lines.join("\n\n")}\n` : `${body}\n`;
}

/** Number everything in order: rewrite each label and every reference;
 *  turn [[tbl:id]] (and eq, thm) into a reference. */
export function renumberNumbered(md: string): string {
  const { items } = readNumbered(md);
  const by = new Map(items.map((x) => [x.id, x]));
  const ref = (id: string, word: string) => {
    const x = by.get(id);
    return numberedRef(x ? x.word : word, x ? x.number : "?", id);
  };
  const placeholderId = (kind: string, had: string | undefined, rest: string) => (had ? `${had}${rest}` : `${kind}-${rest}`);
  let out = "";
  let at = 0;
  for (const x of items) {
    out += md.slice(at, x.numberAt) + String(x.number);
    at = x.numberEnd;
  }
  out += md.slice(at);
  return mapProse(out, (t) =>
    t
      .replace(PLACEHOLDER_RE, (_, kind: string, had: string | undefined, rest: string) => {
        const id = placeholderId(kind, had, rest);
        return ref(id, kind === "tbl" ? "Table" : kind === "eq" ? "Equation" : "Theorem");
      })
      .replace(REF_RE, (_, word: string, _n: string, id: string) => ref(id, word)),
  );
}

/** For export: references as plain text ("Table 2"); the hidden lines go
 *  with the others (format/meta.ts). */
export const stripNumbered = (md: string): string => mapProse(md, (t) => t.replace(REF_RE, (_, word: string, n: string) => `${word} ${n}`));

/** Problems for `check`. */
export function numberedProblems(md: string): string[] {
  const { items } = readNumbered(md);
  const ids = new Set(items.map((x) => x.id));
  const out: string[] = [];
  for (const m of matchProse(md, REF_RE)) if (!ids.has(m[3])) out.push(`A reference to “${m[3]}” points at nothing (it reads “${m[1]} ?”): the ${kindOfWord(m[1])} is gone, or was changed outside Simplesaurus.`);
  for (const m of matchProse(md, PLACEHOLDER_RE)) {
    const id = m[2] ? `${m[2]}${m[3]}` : `${m[1]}-${m[3]}`;
    if (!ids.has(id)) out.push(`[[${m[1]}:${m[3]}]] points at nothing.`);
  }
  return out;
}

const QUARTO: Record<string, string> = { Theorem: "thm", Lemma: "lem", Proposition: "prp", Corollary: "cor", Definition: "def", Example: "exm", Remark: "rem" };

/** For Pandoc and Quarto (quarto.org, "Cross References"): a table's
 *  caption as `: Caption {#tbl-id}` under it, an equation as
 *  `$$ … $$ {#eq-id}`, a theorem as a `::: {#thm-id}` div, and references
 *  as `@id`. Quarto numbers them, so the labels and tags go. */
export function pandocNumbered(md: string): string {
  const { items } = readNumbered(md);
  const label = (x: Numbered) => (x.kind === "theorem" ? `${QUARTO[x.word] ?? "thm"}-${x.id.replace(/^thm-/, "")}` : x.id);
  const by = new Map(items.map((x) => [x.id, x]));
  const blocks = blocksOf(md);
  let out = md;
  for (const x of [...items].reverse()) {
    const text = md.slice(x.at, x.end);
    if (x.kind === "table") {
      const caption = text.replace(TABLE_LABEL, "").trim();
      const table = blocks.find((b) => b.at > x.end && b.kind === "para");
      if (!table || !/^\s*\|/.test(table.text)) continue;
      out = out.slice(0, x.at) + `${table.text}\n\n: ${caption} {#${label(x)}}` + out.slice(table.end);
    } else if (x.kind === "equation") {
      const tex = MATH_BLOCK.exec(text)![1].replace(TAG, "").replace(/[ \t]+$/gm, "").trimEnd();
      out = out.slice(0, x.at) + `$$\n${tex}\n$$ {#${label(x)}}` + out.slice(x.end);
    } else {
      const m = THEOREM_LABEL.exec(text)!;
      const name = (m[4] ?? "").trim().replace(/^\(|\)$/g, "");
      out = out.slice(0, x.at) + `::: {#${label(x)}}${name ? `\n## ${name}` : ""}\n\n${text.slice(m[0].length).trim()}\n\n:::` + out.slice(x.end);
    }
  }
  return mapProse(out, (t) => t.replace(REF_RE, (whole, _w: string, _n: string, id: string) => (by.has(id) ? `@${label(by.get(id)!)}` : whole)));
}
