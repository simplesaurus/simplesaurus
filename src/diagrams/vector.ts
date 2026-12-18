// A drawing in box characters, redrawn as shapes (SVG) for an exported
// page, in the look of the style it is exported in.
//
// In the file and the editor a diagram is text: lines of box-drawing
// characters that any editor shows. On a page to print that has costs: the
// characters come from whatever code font has them (and Latin Modern Mono,
// LaTeX's, has none, so its boxes came out broken), bars show seams between
// their blocks, and every diagram looks like a terminal whatever the
// document looks like. So for export the characters are read back as what
// they draw: lines, boxes, arrowheads, bars, markers and words.
//
// Every kind of diagram draws on one grid of characters (canvas.ts), so one
// reader serves them all, and one that is added later. Nothing here knows
// what a flowchart is. A character it doesn't know is set as text in its
// cell, so a new one still shows.
//
// A style's look is a DiagramTheme (print.ts keeps one with each style).

/** How a style draws a diagram. Lengths are in the drawing's own units: a
 *  character's cell is CW wide and CH tall. */
export interface DiagramTheme {
  /** Lines, arrowheads and markers. */
  ink: string;
  /** A light line's width; a heavy or double one is twice it. */
  line: number;
  /** A box's corners: 0 for square. */
  radius: number;
  /** A box with nothing boxed inside it, and the words in it. */
  fill: string;
  boxInk: string;
  /** A box that holds other boxes. */
  frame: string;
  /** Words outside a box. */
  text: string;
  /** A bar's blocks. */
  bar: string;
}

export const CW = 8;
export const CH = 16;
const FONT = 12;

const U = 1, D = 2, L = 4, R = 8;
type Weight = "light" | "heavy" | "dashed" | "dotted";

interface Stroke {
  sides: number;
  weight: Weight;
  round?: boolean;
}

const s = (sides: number, weight: Weight = "light", round = false): Stroke => ({ sides, weight, round });
/** What each line character draws: the sides of its cell it reaches. (A
 *  double line is drawn heavy: it marks the same thing, a stronger border.) */
const STROKES: Record<string, Stroke> = {
  "─": s(L | R), "│": s(U | D), "┌": s(D | R), "┐": s(D | L), "└": s(U | R), "┘": s(U | L),
  "├": s(U | D | R), "┤": s(U | D | L), "┬": s(D | L | R), "┴": s(U | L | R), "┼": s(U | D | L | R),
  "╭": s(D | R, "light", true), "╮": s(D | L, "light", true), "╰": s(U | R, "light", true), "╯": s(U | L, "light", true),
  "━": s(L | R, "heavy"), "┃": s(U | D, "heavy"), "┏": s(D | R, "heavy"), "┓": s(D | L, "heavy"), "┗": s(U | R, "heavy"), "┛": s(U | L, "heavy"),
  "═": s(L | R, "heavy"), "║": s(U | D, "heavy"), "╔": s(D | R, "heavy"), "╗": s(D | L, "heavy"), "╚": s(U | R, "heavy"), "╝": s(U | L, "heavy"),
  "╟": s(U | D | R, "heavy"), "╢": s(U | D | L, "heavy"), "╤": s(D | L | R, "heavy"), "╧": s(U | L | R, "heavy"),
  "╌": s(L | R, "dashed"), "╎": s(U | D, "dashed"), "┆": s(U | D, "dashed"), "┈": s(L | R, "dotted"),
};

/** An arrowhead: the side its point is on. */
const HEADS: Record<string, number> = { "▲": U, "▼": D, "◀": L, "▶": R, "►": R, "◄": L };
/** A block: how much of the cell's width it fills, from the left, and how solid it is. */
const BLOCKS: Record<string, [number, number]> = {
  "█": [1, 1], "▉": [7 / 8, 1], "▊": [6 / 8, 1], "▋": [5 / 8, 1], "▌": [4 / 8, 1], "▍": [3 / 8, 1], "▎": [2 / 8, 1], "▏": [1 / 8, 1],
  "▓": [1, 0.75], "▒": [1, 0.5], "▞": [1, 0.5], "░": [1, 0.25],
};
const MARKERS = new Set(["●", "○", "◉", "◌", "◆", "◇", "■"]);

const TWO_CELLS = /[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const NO_CELL = /[\u200d\ufe00-\ufe0f\u0300-\u036f\ufeff]/;

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const n = (v: number) => String(Math.round(v * 100) / 100);

/** About how wide a word sets in a text font, in ems: enough to tell one
 *  that would run past its place in the drawing. */
function ems(text: string): number {
  let w = 0;
  for (const ch of text) w += /[iljtfrI.,:;'|! ]/.test(ch) ? 0.32 : /[mwMW@]/.test(ch) ? 0.9 : /[A-Z]/.test(ch) ? 0.7 : 0.57;
  return w;
}

/** The characters laid on their cells: a wide character takes two. */
function grid(text: string): string[][] {
  return text
    .replace(/\n+$/, "")
    .split("\n")
    .map((line) => {
      const row: string[] = [];
      for (const ch of line) {
        if (NO_CELL.test(ch)) continue;
        row.push(ch);
        if (TWO_CELLS.test(ch)) row.push("");
      }
      return row;
    });
}

interface Box {
  r1: number;
  c1: number;
  r2: number;
  c2: number;
  leaf: boolean;
}

/** `text`, a drawing in box characters, as an SVG picture in `theme`. Its
 *  width is in ems of the text around it, so it scales as that text does. */
export function drawingSvg(text: string, theme: DiagramTheme): string {
  const cells = grid(text);
  const rows = cells.length;
  const cols = Math.max(0, ...cells.map((r) => r.length));
  const at = (r: number, c: number): string => cells[r]?.[c] ?? " ";
  const stroke = (r: number, c: number): Stroke | undefined => STROKES[at(r, c)];
  const sides = (r: number, c: number): number => stroke(r, c)?.sides ?? 0;
  const cx = (c: number) => c * CW + CW / 2;
  const cy = (r: number) => r * CH + CH / 2;

  // ---- boxes: a corner, a top edge to the next corner, and so round.
  const boxes: Box[] = [];
  const isCorner = (r: number, c: number, want: number) => sides(r, c) === want;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!isCorner(r, c, D | R)) continue;
      let c2 = c + 1;
      while ((sides(r, c2) & (L | R)) === (L | R)) c2++;
      if (!isCorner(r, c2, D | L)) continue;
      let r2 = r + 1;
      while ((sides(r2, c) & (U | D)) === (U | D)) r2++;
      if (!isCorner(r2, c, U | R) || !isCorner(r2, c2, U | L)) continue;
      let whole = true;
      for (let k = r + 1; k < r2 && whole; k++) whole = (sides(k, c2) & (U | D)) === (U | D);
      for (let k = c + 1; k < c2 && whole; k++) whole = (sides(r2, k) & (L | R)) === (L | R);
      if (whole) boxes.push({ r1: r, c1: c, r2, c2, leaf: true });
    }
  }
  const inside = (b: Box, r: number, c: number) => r > b.r1 && r < b.r2 && c > b.c1 && c < b.c2;
  for (const b of boxes) b.leaf = !boxes.some((o) => o !== b && inside(b, o.r1, o.c1));
  /** The innermost box a cell is in. */
  const boxOf = (r: number, c: number): Box | undefined => boxes.filter((b) => inside(b, r, c)).sort((a, b) => (a.r2 - a.r1) * (a.c2 - a.c1) - (b.r2 - b.r1) * (b.c2 - b.c1))[0];

  const out: string[] = [];
  // Frames first, then the boxes in them, so each is over what holds it.
  for (const b of [...boxes].sort((a, b2) => Number(a.leaf) - Number(b2.leaf))) {
    const fill = b.leaf ? theme.fill : theme.frame;
    if (fill === "none") continue;
    out.push(`<rect x="${n(cx(b.c1))}" y="${n(cy(b.r1))}" width="${n((b.c2 - b.c1) * CW)}" height="${n((b.r2 - b.r1) * CH)}" rx="${n(theme.radius)}" fill="${fill}"/>`);
  }

  // ---- blocks (bars): runs of the same solidity are one shape, so a bar has no seams.
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const first = BLOCKS[at(r, c)];
      if (!first) continue;
      let width = 0;
      let c2 = c;
      // (Full blocks, and then at most one part block, which ends the bar.)
      for (; c2 < cols; c2++) {
        const b = BLOCKS[at(r, c2)];
        if (!b || b[1] !== first[1]) break;
        width += b[0];
        if (b[0] < 1) { c2++; break; }
      }
      // A bar stands clear of the rows above and below it.
      const top = r * CH + CH * 0.12;
      const bottom = (r + 1) * CH - CH * 0.12;
      out.push(`<rect x="${n(c * CW)}" y="${n(top)}" width="${n(width * CW)}" height="${n(bottom - top)}" fill="${theme.bar}"${first[1] < 1 ? ` opacity="${first[1]}"` : ""}/>`);
      c = c2 - 1;
    }
  }

  // ---- lines: each character's half lines, joined into as long a line as they make.
  const width = (w: Weight) => (w === "heavy" ? theme.line * 2 : theme.line);
  const dash = (w: Weight) => (w === "dashed" ? ` stroke-dasharray="${n(theme.line * 4)} ${n(theme.line * 3)}"` : w === "dotted" ? ` stroke-dasharray="${n(theme.line)} ${n(theme.line * 3)}"` : "");
  type Seg = { a: number; b: number; w: Weight };
  const across = new Map<number, Seg[]>();
  const down = new Map<number, Seg[]>();
  const add = (into: Map<number, Seg[]>, key: number, a: number, b: number, w: Weight) => {
    const list = into.get(key) ?? [];
    const last = list[list.length - 1];
    if (last && last.w === w && Math.abs(last.b - a) < 0.01) last.b = b;
    else list.push({ a, b, w });
    into.set(key, list);
  };
  const corners: string[] = [];
  /** The line a marker or arrowhead sits on runs under it, to its middle. */
  const facing = (r: number, c: number): number => (sides(r, c - 1) & R ? L : 0) | (sides(r, c + 1) & L ? R : 0) | (sides(r - 1, c) & D ? U : 0) | (sides(r + 1, c) & U ? D : 0);
  const weightBy = (r: number, c: number): Weight => stroke(r, c - 1)?.weight ?? stroke(r, c + 1)?.weight ?? stroke(r - 1, c)?.weight ?? stroke(r + 1, c)?.weight ?? "light";
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = at(r, c);
      const st = STROKES[ch] ?? (MARKERS.has(ch) ? s(facing(r, c), weightBy(r, c)) : undefined);
      if (!st?.sides) continue;
      const x = cx(c);
      const y = cy(r);
      const radius = st.round ? Math.max(theme.radius, 4) : boxes.some((b) => (b.r1 === r || b.r2 === r) && (b.c1 === c || b.c2 === c)) ? theme.radius : 0;
      const turn = st.sides === (D | R) || st.sides === (D | L) || st.sides === (U | R) || st.sides === (U | L);
      if (turn && radius > 0 && STROKES[ch]) {
        // A rounded corner: in from one side, round, out of the other.
        const q = Math.min(radius, CW / 2, CH / 2);
        const vy = st.sides & D ? 1 : -1;
        const hx = st.sides & R ? 1 : -1;
        corners.push(`<path d="M${n(x)} ${n(y + (vy * CH) / 2)}L${n(x)} ${n(y + vy * q)}Q${n(x)} ${n(y)} ${n(x + hx * q)} ${n(y)}L${n(x + (hx * CW) / 2)} ${n(y)}" stroke-width="${n(width(st.weight))}"/>`);
        continue;
      }
      if (st.sides & L) add(across, r, x - CW / 2, x, st.weight);
      if (st.sides & R) add(across, r, x, x + CW / 2, st.weight);
      if (st.sides & U) add(down, c, y - CH / 2, y, st.weight);
      if (st.sides & D) add(down, c, y, y + CH / 2, st.weight);
    }
  }
  // (Down the columns a line's halves arrive row by row, so they are joined here.)
  for (const list of down.values()) {
    list.sort((p, q) => p.a - q.a);
    for (let i = list.length - 1; i > 0; i--) {
      const prev = list[i - 1];
      const here = list[i];
      if (prev && here && prev.w === here.w && Math.abs(prev.b - here.a) < 0.01) {
        prev.b = here.b;
        list.splice(i, 1);
      }
    }
  }
  const lines: string[] = [];
  for (const [r, list] of across) for (const g of list) lines.push(`<line x1="${n(g.a)}" y1="${n(cy(r))}" x2="${n(g.b)}" y2="${n(cy(r))}" stroke-width="${n(width(g.w))}"${dash(g.w)}/>`);
  for (const [c, list] of down) for (const g of list) lines.push(`<line x1="${n(cx(c))}" y1="${n(g.a)}" x2="${n(cx(c))}" y2="${n(g.b)}" stroke-width="${n(width(g.w))}"${dash(g.w)}/>`);
  if (lines.length || corners.length) out.push(`<g fill="none" stroke="${theme.ink}" stroke-linecap="square" stroke-linejoin="round">${lines.join("")}${corners.join("")}</g>`);

  // ---- arrowheads and markers. (In a filled box they are the colour of its words.)
  const inBox = (r: number, c: number) => (boxOf(r, c)?.leaf && theme.fill !== "none" ? theme.boxInk : theme.ink);
  const marks: string[] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const ch = at(r, c);
      const x = cx(c);
      const y = cy(r);
      const head = HEADS[ch];
      if (head) {
        // The point reaches the line it points at, where there is one, and
        // its line runs into its base.
        const long = 8;
        const half = 3.7;
        const ink = inBox(r, c);
        if (head === R || head === L) {
          const dir = head === R ? 1 : -1;
          const meets = sides(r, c + dir) & (U | D);
          const tip = x + dir * (meets ? CW : CW / 2);
          if (sides(r, c - dir) & (L | R)) marks.push(`<path d="M${n(x - (dir * CW) / 2)} ${n(y)}L${n(tip - dir * long)} ${n(y)}" stroke="${ink}" stroke-width="${n(theme.line)}"/>`);
          marks.push(`<path d="M${n(tip)} ${n(y)}L${n(tip - dir * long)} ${n(y - half)}L${n(tip - dir * long)} ${n(y + half)}Z" fill="${ink}"/>`);
        } else {
          const dir = head === D ? 1 : -1;
          const meets = sides(r + dir, c) & (L | R);
          const tip = y + dir * (meets ? CH : CH / 2 - 1);
          if (sides(r - dir, c) & (U | D)) marks.push(`<path d="M${n(x)} ${n(y - (dir * CH) / 2)}L${n(x)} ${n(tip - dir * long)}" stroke="${ink}" stroke-width="${n(theme.line)}"/>`);
          marks.push(`<path d="M${n(x)} ${n(tip)}L${n(x - half)} ${n(tip - dir * long)}L${n(x + half)} ${n(tip - dir * long)}Z" fill="${ink}"/>`);
        }
      } else if (MARKERS.has(ch)) {
        const ink = inBox(r, c);
        const open = `fill="#fff" stroke="${ink}" stroke-width="${n(theme.line)}"`;
        const solid = `fill="${ink}"`;
        const diamond = `M${n(x)} ${n(y - 4)}L${n(x + 3.6)} ${n(y)}L${n(x)} ${n(y + 4)}L${n(x - 3.6)} ${n(y)}Z`;
        if (ch === "●") marks.push(`<circle cx="${n(x)}" cy="${n(y)}" r="3.2" ${solid}/>`);
        else if (ch === "○") marks.push(`<circle cx="${n(x)}" cy="${n(y)}" r="3" ${open}/>`);
        else if (ch === "◌") marks.push(`<circle cx="${n(x)}" cy="${n(y)}" r="3" ${open} stroke-dasharray="1.5 1.5"/>`);
        else if (ch === "◉") marks.push(`<circle cx="${n(x)}" cy="${n(y)}" r="3.4" ${open}/><circle cx="${n(x)}" cy="${n(y)}" r="1.5" ${solid}/>`);
        else if (ch === "◆") marks.push(`<path d="${diamond}" ${solid}/>`);
        else if (ch === "◇") marks.push(`<path d="${diamond}" ${open}/>`);
        else marks.push(`<rect x="${n(x - 3)}" y="${n(y - 3)}" width="6" height="6" ${solid}/>`);
      }
    }
  }
  out.push(...marks);

  // ---- words: each run of characters that draw nothing, set as text.
  const draws = (ch: string) => ch === "" || ch in STROKES || ch in HEADS || ch in BLOCKS || MARKERS.has(ch);
  const blank = (ch: string) => ch === " " || ch === "\u00a0";
  const words: string[] = [];
  for (let r = 0; r < rows; r++) {
    const row = cells[r] ?? [];
    for (let c = 0; c < row.length; c++) {
      const ch = row[c] ?? " ";
      if (blank(ch) || draws(ch)) continue;
      // A run: up to two spaces in a row end it (columns of a table stay columns).
      let end = c;
      let run = "";
      for (let k = c; k < row.length; k++) {
        const here = row[k] ?? " ";
        if (here === "") continue;
        if (draws(here)) break;
        if (blank(here) && (blank(row[k + 1] ?? " ") || draws(row[k + 1] ?? " "))) break;
        run += here;
        end = k;
        if (TWO_CELLS.test(here)) end = k + 1;
      }
      // Marks with no letter or digit among them (ticks, underlines, a row
      // of dots) are part of the drawing: each stays in its own cell.
      if (!/[\p{L}\p{N}]/u.test(run)) {
        const colour = boxOf(r, c)?.leaf && theme.fill !== "none" ? ` fill="${theme.boxInk}"` : "";
        let k = c;
        for (const one of run) {
          while ((row[k] ?? " ") === "") k++;
          if (!blank(one)) words.push(`<text x="${n(cx(k))}" y="${n(cy(r))}" dy="0.35em" text-anchor="middle"${colour}>${esc(one)}</text>`);
          k++;
        }
        c = end;
        continue;
      }
      // Between two walls with the same room each side, it is centred between them.
      let left = c - 1;
      while (left >= 0 && blank(row[left] ?? " ")) left--;
      let right = end + 1;
      while (right < row.length && blank(row[right] ?? " ")) right++;
      const wall = (k: number) => k >= 0 && k < row.length && (sides(r, k) & (U | D)) !== 0;
      const centred = wall(left) && wall(right) && Math.abs(c - left - (right - end)) <= 1;
      const room = centred ? (right - left - 1) * CW : (right - c) * CW - 2;
      const fits = ems(run) * FONT <= room;
      const box = boxOf(r, c);
      const colour = box?.leaf && theme.fill !== "none" ? theme.boxInk : theme.text;
      const x = centred ? (cx(left) + cx(right)) / 2 : c * CW;
      words.push(`<text x="${n(x)}" y="${n(cy(r))}" dy="0.35em"${centred ? ' text-anchor="middle"' : ""}${colour === theme.text ? "" : ` fill="${colour}"`}${fits ? "" : ` textLength="${n(room)}" lengthAdjust="spacingAndGlyphs"`}>${esc(run)}</text>`);
      c = end;
    }
  }
  if (words.length) out.push(`<g fill="${theme.text}" font-size="${FONT}" xml:space="preserve">${words.join("")}</g>`);

  const w = cols * CW;
  const h = rows * CH;
  return `<svg class="drawing" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${n(cols * 0.6)}em" role="img" aria-label="Diagram">${out.join("")}</svg>`;
}
