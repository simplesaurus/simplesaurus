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

// ------------------------------------------------------------------ all

const READERS: Partial<Record<DiagramKind, (art: string) => string | null>> = {
  tree: readTree,
  layers: readLayers,
  timeline: readTimeline,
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
