// Before and after, for text: one pair a line, "old => new", drawn side by
// side with the words that changed underlined on each side. For messages a
// user sees, a renamed function, a line of config: what exactly changed.
//
//   got int      →  got number
//       ───             ──────
//
// Too wide for one line, a pair is drawn one side above the other, marked
// − and +. "=> new" is something added, "old =>" something taken away.

import { strWidth } from "./canvas";
import { lines } from "./charts";

export const DIFF_WIDTH = 80;
const ARROW = "  →  ";

/** Words, runs of space and single punctuation marks: the pieces compared. */
const tokens = (s: string) => s.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];

/** Which tokens of each side are not in their longest common sequence. */
function changed(a: string[], b: string[]): [boolean[], boolean[]] {
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i]![j] = a[i] === b[j] ? L[i + 1]![j + 1]! + 1 : Math.max(L[i + 1]![j]!, L[i]![j + 1]!);
  const ca = a.map(() => true), cb = b.map(() => true);
  for (let i = 0, j = 0; i < n && j < m; ) {
    if (a[i] === b[j]) (ca[i++] = false), (cb[j++] = false);
    else if (L[i + 1]![j]! >= L[i]![j + 1]!) i++;
    else j++;
  }
  return [ca, cb];
}

/** The line under a side: ─ under each changed token that isn't space. */
const underline = (toks: string[], marks: boolean[]) =>
  toks.map((t, i) => (marks[i] && t.trim() ? "─" : " ").repeat(strWidth(t))).join("").trimEnd();

export interface DiffPair { before: string; after: string }

export function readDiff(src: string): DiffPair[] {
  return lines(src)
    .filter((l) => l.includes("=>"))
    .map((l) => {
      const i = l.indexOf("=>");
      return { before: l.slice(0, i).trim(), after: l.slice(i + 2).trim() };
    });
}

function layout(src: string) {
  const pairs = readDiff(src).map((p) => {
    const [ta, tb] = [tokens(p.before), tokens(p.after)];
    const [ca, cb] = changed(ta, tb);
    return { ...p, under: [underline(ta, ca), underline(tb, cb)] as const };
  });
  const left = Math.max(0, ...pairs.map((p) => strWidth(p.before)));
  const right = Math.max(0, ...pairs.map((p) => strWidth(p.after)));
  return { pairs, left, side: left + ARROW.length + right <= DIFF_WIDTH };
}

const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - strWidth(s)));

export function diffChart(src: string): string {
  const { pairs, left, side } = layout(src);
  const out: string[] = [];
  for (const p of pairs) {
    if (side) {
      out.push(`${pad(p.before, left)}${ARROW}${p.after}`.trimEnd());
      if (p.under[0] || p.under[1]) out.push(`${pad(p.under[0], left)}${" ".repeat(ARROW.length)}${p.under[1]}`.trimEnd());
    } else {
      // One above the other, each marked: − before, + after.
      out.push(`− ${p.before}`.trimEnd());
      if (p.under[0]) out.push(`  ${p.under[0]}`);
      out.push(`+ ${p.after}`.trimEnd());
      if (p.under[1]) out.push(`  ${p.under[1]}`);
      out.push("");
    }
  }
  return out.join("\n").trimEnd();
}

export function diffWarnings(src: string): string[] {
  const all = lines(src);
  const out: string[] = [];
  if (!readDiff(src).length) out.push("No pairs: add a line like “got int => got number”, the before and the after either side of =>.");
  for (const l of all) if (!l.includes("=>")) out.push(`“${l}” has no => between its before and after, so it isn't drawn.`);
  return out;
}

/** In plain English: each pair, and what changed in it. */
export function diffInWords(src: string): string {
  const pairs = readDiff(src);
  if (!pairs.length) return "Before and after, with nothing in it.";
  const says = pairs.map((p) => (!p.before ? `Added: “${p.after}”.` : !p.after ? `Taken away: “${p.before}”.` : p.before === p.after ? `Unchanged: “${p.before}”.` : `“${p.before}” becomes “${p.after}”.`));
  return [`Before and after, ${pairs.length} line${pairs.length === 1 ? "" : "s"}.`, ...says].join(" ");
}
