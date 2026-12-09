// A board: columns of cards, as on a ticket board. One column a line,
// "Coding: DM-5714 @dm-5714, DM-5910"; a card's words from " @" on go on
// its second line (who has it), and a status word at its start marks it
// (marks.ts): "here" is drawn double, "none" (nobody on it) dashed.
//
//   Coding            Code Review
//   ━━━━━━━━━━━━━━━   ━━━━━━━━━━━━━━━
//   ┌─────────────┐   ┌─────────────┐
//   │ DM-5714     │   │ DM-5718     │
//   │ @dm-5714    │   │ @dm-5718    │
//   └─────────────┘   └─────────────┘

import { strWidth } from "./canvas";
import { lines } from "./charts";
import { markKey, readMark, type Marked } from "./marks";

export const BOARD_WIDTH = 80;
const GAP = 2;
const MIN_CARD = 11;

export interface Card { marked: Marked; title: string; who: string }
export interface Column { name: string; cards: Card[] }

function readCard(text: string): Card {
  const marked = readMark(text);
  const at = marked.rest.search(/\s@/);
  const [title, who] = at < 0 ? [marked.rest, ""] : [marked.rest.slice(0, at).trim(), marked.rest.slice(at).trim()];
  return { marked, title, who };
}

export function readBoard(src: string): Column[] {
  const cols: Column[] = [];
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const name = line.slice(0, i).trim();
    const cards = line.slice(i + 1).split(",").map((c) => c.trim()).filter(Boolean).map(readCard);
    if (name) cols.push({ name, cards });
  }
  return cols;
}

const BORDERS = {
  single: ["┌", "─", "┐", "│", "└", "┘"],
  double: ["╔", "═", "╗", "║", "╚", "╝"],
  dashed: ["┌", "╌", "┐", "╎", "└", "┘"],
} as const;

const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - strWidth(s)));
const cardLines = (c: Card) => [`${c.marked.mark ? `${c.marked.mark.glyph} ` : ""}${c.title}`, ...(c.who ? [c.who] : [])];

function layout(src: string) {
  const cols = readBoard(src);
  // Every column as wide as the widest card or name, so the board is even.
  const inner = Math.max(MIN_CARD, ...cols.flatMap((c) => c.cards.flatMap(cardLines).map((l) => strWidth(l) + 2)));
  const w = Math.max(inner + 2, ...cols.map((c) => strWidth(c.name)));
  return { cols, w, width: cols.length * w + Math.max(0, cols.length - 1) * GAP };
}

function drawCard(c: Card, w: number): string[] {
  const [tl, h, tr, v, bl, br] = BORDERS[c.marked.mark?.border ?? "single"];
  return [tl + h.repeat(w - 2) + tr, ...cardLines(c).map((l) => `${v} ${pad(l, w - 4)} ${v}`), bl + h.repeat(w - 2) + br];
}

export function boardChart(src: string): string {
  const { cols, w } = layout(src);
  if (!cols.length) return "";
  const blocks = cols.map((c) => [pad(c.name, w), "━".repeat(w), ...c.cards.flatMap((card) => drawCard(card, w))]);
  const rows = Math.max(...blocks.map((b) => b.length));
  const out = Array.from({ length: rows }, (_, r) => blocks.map((b) => pad(b[r] ?? "", w)).join(" ".repeat(GAP)).trimEnd());
  const key = markKey(cols.flatMap((c) => c.cards.map((card) => card.marked)));
  if (key) out.push("", key);
  return out.join("\n");
}

export function boardWarnings(src: string): string[] {
  const { cols, width } = layout(src);
  const out: string[] = [];
  if (!cols.length) out.push("No columns: add a line like “Coding: DM-5714 @dm-5714, DM-5910”.");
  if (width > BOARD_WIDTH) out.push(`The board is ${width} characters wide, more than ${BOARD_WIDTH}: shorten the cards, or use fewer columns.`);
  return out;
}

/** In plain English: each column and its cards. */
export function boardInWords(src: string): string {
  const cols = readBoard(src);
  if (!cols.length) return "Board with nothing on it.";
  const card = (c: Card) => [c.title, c.marked.mark ? (c.marked.word === "-" ? c.marked.mark.name : c.marked.word.toLowerCase()) : "", c.who.replace(/^@/, "")].filter(Boolean).join(", ");
  const says = cols.map((c) => (c.cards.length ? `${c.name}: ${c.cards.map(card).join("; ")}.` : `${c.name}: empty.`));
  return [`Board with ${cols.length} column${cols.length === 1 ? "" : "s"} and ${cols.reduce((n, c) => n + c.cards.length, 0)} cards.`, ...says].join(" ");
}
