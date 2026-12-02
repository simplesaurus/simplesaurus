// Reading a diagram's drawing back into its source, for the kinds whose
// drawings say everything their source does (render.ts draws them):
//
//   tree       the names and their indents
//   layers     each row's boxes, top to bottom
//   timeline   when and what, one event a line
//   sequence   the participants (the boxes along the top) and each message
//
// A drawing is only ever taken as its own source when the source read
// from it draws it again exactly (`sourceOfArt`): anything else (a
// drawing changed by hand, a kind not read yet, a reader's mistake) gives
// null, and the diagram keeps a hidden source as before (format.ts).

import { render, type DiagramKind } from "./render";
import { strWidth } from "./canvas";

/** Characters of a column: box-drawing art is laid out by width. */
const cols = (line: string) => [...line];
/** Text from column `a` to `b` of a line (by character width). */
function slice(line: string, a: number, b = Infinity): string {
  let out = "";
  let x = 0;
  for (const ch of cols(line)) {
    const w = strWidth(ch);
    if (x >= a && x + w <= b) out += ch;
    x += w;
  }
  return out;
}
/** The column a character is at (the first, from `from`), or -1. */
function colOf(line: string, chars: string, from = 0): number {
  let x = 0;
  for (const ch of cols(line)) {
    if (x >= from && chars.includes(ch)) return x;
    x += strWidth(ch);
  }
  return -1;
}

// ------------------------------------------------------------------ tree

function readTree(art: string): string | null {
  const out: string[] = [];
  for (const line of art.split("\n")) {
    const m = /^((?:│ {3}| {4})*)(├── |└── )(.*)$/.exec(line);
    if (m) {
      const depth = cols(m[1]).length / 4 + 1;
      out.push("  ".repeat(depth) + m[3]);
    } else if (line && !/^[ │├└]/.test(line)) out.push(line);
    else return null;
  }
  return out.join("\n");
}

// ---------------------------------------------------------------- layers

function readLayers(art: string): string | null {
  const lines = art.split("\n");
  const out: string[] = [];
  // Each layer is five lines: the box's top, its label, its bottom, then
  // two of lines to the next.
  for (let i = 1; i < lines.length; i += 5) {
    const boxes = [...lines[i].matchAll(/│([^│]*)│/g)].map((m) => m[1].trim());
    if (!boxes.length || boxes.some((b) => !b)) return null;
    // A line starting "#" is a comment in a source: "| #7" isn't.
    out.push((boxes[0].startsWith("#") ? "| " : "") + boxes.join(" | "));
  }
  return out.join("\n");
}

// -------------------------------------------------------------- timeline

function readTimeline(art: string): string | null {
  const out: string[] = [];
  for (const line of art.split("\n")) {
    const m = /^(.*?)\s+[●◆](?:\s{2}(.*))?$/.exec(line);
    if (m) out.push(m[2] ? `${m[1].trim()}: ${m[2]}` : m[1].trim());
    else if (!/^\s*│$/.test(line)) return null;
  }
  return out.join("\n");
}

// -------------------------------------------------------------- sequence

function readSequence(art: string): string | null {
  const lines = art.split("\n");
  if (lines.length < 6) return null;
  // The participants: the boxes along the top, left to right; each one's
  // lifeline is under its bottom edge's ┬.
  const names = [...lines[1].matchAll(/│ ([^│]*?) │/g)].map((m) => m[1].trim());
  const centres: number[] = [];
  for (let from = 0; ; ) {
    const c = colOf(lines[2], "┬", from);
    if (c < 0) break;
    centres.push(c);
    from = c + 1;
  }
  if (!names.length || names.length !== centres.length) return null;
  const at = (c: number) => centres.indexOf(c);
  const out = names.map((n) => `participant ${n}`);
  // Messages: three lines each from line 3, up to the boxes at the bottom.
  const end = lines.length - 3;
  for (let r = 3; r + 1 < end; r += 3) {
    const label = lines[r];
    const arrow = lines[r + 1];
    const self = /┐ ?(.*)$/.exec(label);
    if (self && arrow.includes("┘")) {
      // A call to itself: ├──┐ label, then ├◀─┘ under it.
      const c = colOf(label, "├");
      const who = at(c);
      if (who < 0) return null;
      const dashed = slice(label, c + 1, c + 3) === "╌╌";
      // The label, without the lifelines to its right.
      const text = self[1].replace(/│/g, " ").trim();
      out.push(`${names[who]} ${dashed ? "..>" : "->"} ${names[who]}${text ? `: ${text}` : ""}`);
      continue;
    }
    const head = colOf(arrow, "▶◀");
    if (head < 0) return null;
    const right = slice(arrow, head, head + 1) === "▶";
    // From the lifeline it points at, back along the line to where it
    // starts: ├ (pointing right) or ┤ (pointing left), crossing others as ┼.
    const to = right ? head + 1 : head - 1;
    if (at(to) < 0) return null;
    const tail = right ? "├" : "┤";
    let from = -1;
    for (let c = right ? to - 1 : to + 1; c >= 0 && c < strWidth(arrow); c += right ? -1 : 1) {
      const ch = slice(arrow, c, c + 1);
      if (at(c) >= 0) {
        if (ch === tail) {
          from = c;
          break;
        }
        if (ch !== "┼") return null;
      } else if (!/[─╌▶◀]/.test(ch)) return null;
    }
    if (from < 0) return null;
    const dashed = /╌/.test(slice(arrow, Math.min(from, to), Math.max(from, to)));
    const text = label.replace(/[│]/g, " ").trim();
    out.push(`${names[at(from)]} ${dashed ? "..>" : "->"} ${names[at(to)]}${text ? `: ${text}` : ""}`);
  }
  return out.join("\n");
}

// --------------------------------------------------------- events across

/** Text on a line in runs (words with single spaces between), each with
 *  the column it is centred on. */
function runs(line: string): { text: string; centre: number }[] {
  const out: { text: string; centre: number }[] = [];
  for (const m of line.matchAll(/\S+(?: \S+)*/g)) {
    const start = strWidth(line.slice(0, m.index));
    out.push({ text: m[0], centre: start + Math.floor((strWidth(m[0]) - 1) / 2) });
  }
  return out;
}

function readEvents(art: string): string | null {
  const lines = art.split("\n");
  if (lines.length < 2) return null;
  const marks: number[] = [];
  for (let from = 0; ; ) {
    const c = colOf(lines[1], "●◆○◇", from);
    if (c < 0) break;
    marks.push(c);
    from = c + 1;
  }
  if (!marks.length) return null;
  // Each run of text belongs to the marker it is centred nearest.
  const nearest = (c: number) => marks.reduce((best, m, i) => (Math.abs(m - c) < Math.abs(marks[best] - c) ? i : best), 0);
  const when = marks.map(() => "");
  const what = marks.map(() => [] as string[]);
  for (const r of runs(lines[0])) when[nearest(r.centre)] = r.text;
  for (const line of lines.slice(2)) for (const r of runs(line)) what[nearest(r.centre)].push(r.text);
  const out = marks.map((_, i) => `${when[i]}: ${what[i].join(" ")}`.trimEnd());
  // Now: where the solid line turns dotted, past the last filled marker.
  // A timeline all done reads as having no now (it draws the same).
  if (/[○◇┈]/.test(lines[1])) {
    const reached = marks.filter((m) => /[●◆]/.test(slice(lines[1], m, m + 1))).length - 1;
    if (reached < 0) return null;
    let at = marks[reached];
    while (reached + 1 < marks.length && at + 1 < marks[reached + 1] && slice(lines[1], at + 1, at + 2) === "─") at++;
    out.push(`now: ${nowOf(marks, at)}`);
  }
  return out.join("\n");
}

/** "now" for column `at` of the line: the event it is past (1 the first),
 *  and how far to the next, in the fewest decimals that draw it there
 *  again (the drawing has one column a step, so 2.4 is read as 2.4). */
function nowOf(marks: number[], at: number): string {
  let i = marks.length - 1;
  while (i > 0 && marks[i] > at) i--;
  if (i === marks.length - 1 || at === marks[i]) return String(i + 1);
  const d = marks[i + 1] - marks[i];
  const k = at - marks[i];
  const cell = (f: number) => Math.min(d - 1, Math.max(1, Math.round(f * d)));
  for (const places of [1, 2, 3]) {
    const step = 10 ** places;
    const fits = Array.from({ length: step - 1 }, (_, j) => (j + 1) / step).filter((f) => cell(f) === k);
    // The one nearest the cell's own fraction.
    if (fits.length) return String(Number((i + 1 + fits.reduce((a, b) => (Math.abs(b - k / d) < Math.abs(a - k / d) ? b : a))).toFixed(places)));
  }
  return String(i + 1 + Math.round((k / d) * 1000) / 1000);
}

// ------------------------------------------------------------------ all

const READERS: Partial<Record<DiagramKind, (art: string) => string | null>> = {
  tree: readTree,
  layers: readLayers,
  timeline: readTimeline,
  events: readEvents,
  sequence: readSequence,
};

/** The kinds whose drawings can be read back. */
export const READABLE = Object.keys(READERS) as DiagramKind[];

/** The source a drawing of `kind` is drawn from, read from the drawing:
 *  only when that source draws it again exactly, otherwise null. */
export function sourceOfArt(kind: DiagramKind, art: string): string | null {
  const read = READERS[kind];
  if (!read || !art.trim()) return null;
  let source: string | null;
  try {
    source = read(art);
  } catch {
    return null;
  }
  return source !== null && render(kind, source) === art ? source : null;
}
