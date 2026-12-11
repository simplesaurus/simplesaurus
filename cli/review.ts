// Notes and suggested edits in a file (src/review/model.ts has the format),
// for an agent dealing with them: list them, accept or reject a suggestion,
// resolve a note. Numbered in the order they appear; acting on one changes
// the numbers after it, so each action prints the list again.

import { dec } from "../src/review/format";
import { codeNotes } from "../src/review/file-form";

export interface ReviewItem {
  n: number;
  kind: "note" | "suggestion";
  /** A note's text. */
  note: string;
  /** The text a note is on. */
  on: string;
  added: string;
  deleted: string;
  from: number;
  to: number;
  /** A note on words in a code block: [from, to) is the quote under the block. */
  quote?: true;
}

// (U+2060 is before each marker in a code block: src/review/format.ts.)
const Z = "[\\u200b\\u2060]?";
const NOTE = new RegExp(`${Z}<!--note: ?([\\s\\S]*?)-->([\\s\\S]*?)\\u2060?<!--/note-->`, "g");
const SUGGESTION = new RegExp(`${Z}<!--del-->([\\s\\S]*?)\\u2060?<!--/del-->(?:${Z}<!--add: ?([\\s\\S]*?)-->)?|${Z}<!--add: ?([\\s\\S]*?)-->`, "g");

/** Inline review marks out of a stretch of text (a note's anchor may hold suggestions). */
const plain = (s: string) => s.replace(/[​\u2060]?<!--(?:add:[\s\S]*?|\/?del|\/?note(?::[\s\S]*?)?)-->/g, "");

export function reviewItems(md: string): ReviewItem[] {
  const found: Omit<ReviewItem, "n">[] = [];
  for (const m of md.matchAll(NOTE)) found.push({ kind: "note", note: dec(m[1]).trim(), on: plain(m[2]), added: "", deleted: "", from: m.index!, to: m.index! + m[0].length });
  for (const m of md.matchAll(SUGGESTION)) {
    found.push({ kind: "suggestion", note: "", on: "", deleted: m[1] ?? "", added: dec(m[2] ?? m[3] ?? ""), from: m.index!, to: m.index! + m[0].length });
  }
  for (const n of codeNotes(md)) found.push({ kind: "note", note: n.note, on: n.on, added: "", deleted: "", from: n.from, to: n.to, quote: true });
  return found.sort((a, b) => a.from - b.from).map((x, i) => ({ ...x, n: i + 1 }));
}

const q = (s: string) => `“${s.length > 90 ? s.slice(0, 87) + "…" : s}”`;

export function describeItem(it: ReviewItem): string {
  if (it.kind === "note") return `${it.n}  note on ${q(it.on)}: ${it.note}`;
  if (it.added && it.deleted) return `${it.n}  suggestion: replace ${q(it.deleted)} with ${q(it.added)}`;
  return it.added ? `${it.n}  suggestion: add ${q(it.added)}` : `${it.n}  suggestion: delete ${q(it.deleted)}`;
}

function item(md: string, n: number, kind: ReviewItem["kind"]): ReviewItem {
  const it = reviewItems(md).find((x) => x.n === n);
  if (!it) throw new Error(`no item ${n} (simplesaurus review <doc> lists them)`);
  if (it.kind !== kind) throw new Error(kind === "note" ? `item ${n} is a suggestion: accept or reject it` : `item ${n} is a note: resolve it`);
  return it;
}

/** Accept (the suggested text stays) or reject (the old text stays) suggestion `n`. */
export function settleSuggestion(md: string, n: number, accept: boolean): string {
  const it = item(md, n, "suggestion");
  return md.slice(0, it.from) + (accept ? it.added : it.deleted) + md.slice(it.to);
}

/** Resolve note `n`: the note goes, the text it was on stays. */
export function resolveNote(md: string, n: number): string {
  const it = item(md, n, "note");
  if (it.quote) {
    const [before, after] = [md.slice(0, it.from).replace(/\n+$/, ""), md.slice(it.to).replace(/^\n+/, "")];
    return before + (after ? "\n\n" + after : "\n");
  }
  const m = new RegExp(NOTE.source).exec(md.slice(it.from, it.to))!;
  return md.slice(0, it.from) + m[2] + md.slice(it.to);
}
