// A drawing made with a pen, a finger or a mouse, kept as text. Its source
// is one line a stroke, and its drawing in the file is made of braille
// characters, each a grid of 2 × 4 dots, so any editor shows roughly what
// was drawn (chart-file.ts has the block both are kept in):
//
//   name: Pump circuit
//   size: 1600 x 600        (its ink's, with a margin: cropInk)
//   pen blue 4: 120,120 120,440 400,440
//   highlighter yellow 28: 800,90,40 1240,90,65
//
// Handwriting has `lines: 2` in place of a name: it is written on ruled
// lines as wide as the page's text, and isn't a figure.
//
// A stroke is its tool, colour and width, then its points as x,y in the
// drawing's own units, with how hard the pen pressed (0 to 100) after them
// when it said. The app shows smooth ink (`inkSvg`); a Word file gets a
// picture (ink-png.ts). No DOM here: the command draws these too.

export type InkTool = "pen" | "highlighter";
export interface InkPoint {
  x: number;
  y: number;
  /** 0 to 100; left out by a mouse, a finger or a pen that doesn't say. */
  p?: number;
}
export interface InkStroke {
  tool: InkTool;
  colour: string;
  width: number;
  points: InkPoint[];
}
export interface Ink {
  name: string;
  width: number;
  height: number;
  strokes: InkStroke[];
  /** How many ruled lines handwriting has; 0 for a diagram. */
  lines: number;
  /** Lines that aren't a name, a size or a stroke: kept as they are, so
   *  changing a drawing never loses something typed into it. */
  unread: string[];
}

export const INK_WIDTH = 1600;
export const INK_HEIGHT = 600;
/** From one ruled line to the next, and the room under the last for the
 *  tails of its letters. */
export const LINE = 160;
/** How wide handwriting's sheet is. It is shown as wide as the page's text,
 *  so this is how much fits on a line: on a tablet's screen its lines are
 *  about 7 mm apart, as on narrow lined paper. */
export const SHEET = 5400;
export const TAILS = 60;
/** How tall capitals and small letters are on a line, for its guides. */
export const CAPITALS = 104;
export const SMALL = 58;
const MIN_SIDE = 50;
const MAX_SIDE = 10_000;
export const MOST_LINES = Math.floor((MAX_SIDE - TAILS) / LINE);

/** Each colour on a light page and on a dark one. */
export const INK_COLOURS: Record<string, { light: string; dark: string }> = {
  black: { light: "#202124", dark: "#e8eaed" },
  grey: { light: "#6f757a", dark: "#9aa0a6" },
  blue: { light: "#1a56c4", dark: "#8ab4f8" },
  red: { light: "#c5221f", dark: "#f28b82" },
  green: { light: "#1e7d34", dark: "#81c995" },
  orange: { light: "#b85c00", dark: "#fcad70" },
  purple: { light: "#7b2fbf", dark: "#c58af9" },
  yellow: { light: "#f5c400", dark: "#fdd663" },
};
export const isInkColour = (c: string) => Object.hasOwn(INK_COLOURS, c);
export const lightInk = (colour: string) => INK_COLOURS[colour]?.light ?? "#202124";
export const darkInk = (colour: string) => INK_COLOURS[colour]?.dark ?? "#e8eaed";
export const HIGHLIGHT_OPACITY = 0.4;

const clamp = (n: number, low: number, high: number) => Math.min(high, Math.max(low, n));

export const emptyInk = (): Ink => ({ name: "", width: INK_WIDTH, height: INK_HEIGHT, strokes: [], lines: 0, unread: [] });

const STROKE = /^(pen|highlighter)\s+([a-z]+)\s+(\d+(?:\.\d+)?)\s*:\s*(\S.*)$/i;
const POINT = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?:,(\d+(?:\.\d+)?))?$/;

/** A stroke's points, or null when one of them isn't a point. */
function readPoints(text: string, width: number, height: number): InkPoint[] | null {
  const out: InkPoint[] = [];
  for (const word of text.trim().split(/\s+/)) {
    const m = POINT.exec(word);
    if (!m) return null;
    const point: InkPoint = { x: clamp(Number(m[1]), 0, width), y: clamp(Number(m[2]), 0, height) };
    if (m[3] !== undefined) point.p = clamp(Number(m[3]), 0, 100);
    out.push(point);
  }
  return out;
}

export function readInk(source: string): Ink {
  const ink = emptyInk();
  const rest: string[] = [];
  let named = false;
  let sized = false;
  // The size first, wherever it is: points are kept inside it.
  for (const raw of source.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const name = /^name\s*:\s*(.*)$/i.exec(line);
    const size = /^size\s*:\s*(\d+)\s*[x×]\s*(\d+)$/i.exec(line);
    const lines = /^lines\s*:\s*(\d+)$/i.exec(line);
    if (lines && !ink.lines) ink.lines = clamp(Number(lines[1]), 1, MOST_LINES);
    else if (name && !named) {
      ink.name = name[1] ?? "";
      named = true;
    } else if (size && !sized) {
      ink.width = clamp(Number(size[1]), MIN_SIDE, MAX_SIDE);
      ink.height = clamp(Number(size[2]), MIN_SIDE, MAX_SIDE);
      sized = true;
    } else rest.push(line);
  }
  for (const line of rest) {
    const m = STROKE.exec(line);
    const colour = (m?.[2] ?? "").toLowerCase();
    const points = m && isInkColour(colour) ? readPoints(m[4] ?? "", ink.width, ink.height) : null;
    if (m && points) ink.strokes.push({ tool: (m[1] ?? "").toLowerCase() as InkTool, colour, width: clamp(Number(m[3]), 1, 200), points });
    else ink.unread.push(line);
  }
  return ink;
}

const pointText = ({ x, y, p }: InkPoint) => `${Math.round(x)},${Math.round(y)}${p === undefined ? "" : `,${Math.round(p)}`}`;

export function writeInk(ink: Ink): string {
  const name = ink.name.replace(/\s+/g, " ").trim();
  return [
    ...(name ? [`name: ${name}`] : []),
    ...(ink.lines ? [`lines: ${ink.lines}`] : []),
    `size: ${ink.width} x ${ink.height}`,
    ...ink.strokes.map((s) => `${s.tool} ${s.colour} ${s.width}: ${s.points.map(pointText).join(" ")}`),
    ...ink.unread,
  ].join("\n");
}

/** Lines of a source that draw nothing, for the command and the Text view. */
export function inkWarnings(source: string): string[] {
  return readInk(source)
    .unread.filter((l) => !l.startsWith("#"))
    .map((l) => `“${l.length > 40 ? `${l.slice(0, 40)}…` : l}” isn't a stroke (pen blue 4: 10,20 30,40), so it isn't drawn.`);
}

// ------------------------------------------------------------ simplifying

/** How far a dropped point may be from the line that replaces it. */
const TOLERANCE = 1.2;
/** Pressure counts as distance too, so a change of width isn't lost. */
const PRESSURE_WEIGHT = 0.25;

/** How far `at` is from the line `a` to `b`, with its pressure. */
function offLine(at: InkPoint, a: InkPoint, b: InkPoint): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const along = dx || dy ? clamp(((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy), 0, 1) : 0;
  const pressed = at.p === undefined || a.p === undefined || b.p === undefined ? 0 : at.p - (a.p + (b.p - a.p) * along);
  return Math.hypot(at.x - (a.x + dx * along), at.y - (a.y + dy * along), pressed * PRESSURE_WEIGHT);
}

/** A stroke's points without those the line between their neighbours gives
 *  anyway (Ramer, Douglas and Peucker's way, without recursion: a long
 *  stroke has thousands). The first and last always stay. */
export function simplify(points: InkPoint[], tolerance = TOLERANCE): InkPoint[] {
  if (points.length < 3) return points;
  const keep = new Set([0, points.length - 1]);
  const todo: [number, number][] = [[0, points.length - 1]];
  for (let part = todo.pop(); part; part = todo.pop()) {
    const [from, to] = part;
    const a = points[from]!;
    const b = points[to]!;
    let worst = tolerance;
    let at = -1;
    for (let i = from + 1; i < to; i++) {
      const d = offLine(points[i]!, a, b);
      if (d > worst) [worst, at] = [d, i];
    }
    if (at < 0) continue;
    keep.add(at);
    todo.push([from, at], [at, to]);
  }
  return points.filter((_, i) => keep.has(i));
}

/** Does a rubber of radius `r` at `at` touch the stroke? */
export function touches(stroke: InkStroke, at: { x: number; y: number }, r: number): boolean {
  const reach = r + stroke.width / 2;
  return stroke.points.some((a, i) => offLine(at, a, stroke.points[i + 1] ?? a) <= reach);
}

// ---------------------------------------------------------------- its size

/** Room left round the ink. */
const MARGIN = 20;
/** A narrow drawing has room either side, up to this width (about half a
 *  page's text), so it is never a sliver, nor made big to fill a page. */
const LEAST_WIDTH = 800;

/** Where the ink is: its strokes with their thickness (null: there is none). */
export function inkBounds(strokes: InkStroke[]): { x: number; y: number; width: number; height: number } | null {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of strokes) {
    // Half its thickness, and as thick as a hard press makes it.
    const r = Math.ceil(widthAt(s, s.points.some((p) => p.p !== undefined) ? 100 : undefined) / 2);
    for (const { x, y } of s.points) {
      left = Math.min(left, x - r);
      top = Math.min(top, y - r);
      right = Math.max(right, x + r);
      bottom = Math.max(bottom, y + r);
    }
  }
  return left > right ? null : { x: left, y: top, width: right - left, height: bottom - top };
}

/** The drawing cut to its ink with a margin round it. It is drawn on paper
 *  with no edges, so its points can be anywhere, before 0 too; one too big
 *  for a file is made smaller. */
export function cropInk(ink: Ink): Ink {
  const wide = inkBounds(ink.strokes);
  if (!wide) return ink;
  // Made a little smaller than it need be, so rounding never leaves it too
  // big and made smaller again each time it is changed.
  const most = MAX_SIDE - 2 * MARGIN;
  const long = Math.max(wide.width, wide.height);
  const k = long <= most ? 1 : (most * 0.98) / long;
  const strokes = ink.strokes.map((s) => ({
    ...s,
    width: k === 1 ? s.width : Math.max(1, Math.round(s.width * k * 10) / 10),
    points: s.points.map((p) => ({ ...p, x: Math.round(p.x * k), y: Math.round(p.y * k) })),
  }));
  const b = inkBounds(strokes)!;
  if (ink.lines) return onLines({ ...ink, strokes }, b);
  const width = Math.max(LEAST_WIDTH, b.width + 2 * MARGIN);
  const [dx, dy] = [Math.floor((width - b.width) / 2) - b.x, MARGIN - b.y];
  return {
    ...ink,
    width,
    height: clamp(b.height + 2 * MARGIN, MIN_SIDE, MAX_SIDE),
    strokes: strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ ...p, x: p.x + dx, y: p.y + dy })) })),
  };
}

/** How many ruled lines ink that goes down to `bottom` needs. */
export const linesFor = (bottom: number) => clamp(Math.ceil((bottom - TAILS) / LINE), 1, MOST_LINES);

/** Handwriting's size: whole lines, as wide as the page's text. */
function onLines(ink: Ink, b: { y: number; height: number }): Ink {
  const lines = linesFor(b.y + b.height);
  return { ...ink, lines, width: SHEET, height: clamp(Math.max(lines * LINE + TAILS, b.y + b.height), MIN_SIDE, MAX_SIDE) };
}

// --------------------------------------------------------- the text drawing

/** The preview's most columns and rows. */
const COLUMNS = 72;
/** Handwriting's: its letters are small beside its width. */
const WRITTEN_COLUMNS = 100;
const MOST_ROWS = 40;
const BLANK = 0x2800;
/** The bit of each dot of a braille character, by row then column. */
const DOTS = [[1, 8], [2, 16], [4, 32], [64, 128]] as const;

/** The drawing in braille characters: every stroke as a thin line. The
 *  highlighter is left out when there is a pen's ink, which it would hide. */
export function inkArt(source: string): string {
  const ink = readInk(source);
  const pens = ink.strokes.filter((s) => s.tool === "pen");
  const strokes = pens.length ? pens : ink.strokes;
  if (!strokes.length) return "";
  const scale = Math.min(((ink.lines ? WRITTEN_COLUMNS : COLUMNS) * 2) / ink.width, (MOST_ROWS * 4) / ink.height);
  const columns = Math.max(1, Math.ceil((ink.width * scale) / 2));
  const rows = Math.max(1, Math.ceil((ink.height * scale) / 4));
  const cells = Array.from({ length: rows }, () => new Array<number>(columns).fill(0));
  const dot = (x: number, y: number) => {
    const cx = clamp(Math.floor(x * scale), 0, columns * 2 - 1);
    const cy = clamp(Math.floor(y * scale), 0, rows * 4 - 1);
    cells[cy >> 2]![cx >> 1]! |= DOTS[cy & 3]![cx & 1]!;
  };
  for (const { points } of strokes)
    points.forEach((a, i) => {
      const b = points[i + 1] ?? a;
      const steps = Math.ceil(Math.max(Math.abs(b.x - a.x), Math.abs(b.y - a.y)) * scale * 2) || 1;
      for (let s = 0; s <= steps; s++) dot(a.x + ((b.x - a.x) * s) / steps, a.y + ((b.y - a.y) * s) / steps);
    });
  // The empty rows above and below go; one between keeps a blank character,
  // so nothing that tidies a file's empty lines takes it out.
  const blank = (row: number[]) => row.every((c) => !c);
  while (cells.length && blank(cells[0]!)) cells.shift();
  while (cells.length && blank(cells.at(-1)!)) cells.pop();
  return cells.map((row) => String.fromCharCode(...row.map((c) => BLANK + c)).replace(/(?!^)\u2800+$/, "")).join("\n");
}

// --------------------------------------------------------- the smooth drawing

/** How wide a stroke is where the pen pressed `p`. */
export const widthAt = (stroke: InkStroke, p: number | undefined) => (p === undefined || stroke.tool === "highlighter" ? stroke.width : stroke.width * (0.35 + (1.3 * p) / 100));

/** One curve of a stroke: from a point, round another, to a third. */
export interface InkCurve {
  from: InkPoint;
  by: InkPoint;
  to: InkPoint;
  width: number;
}

/** Turns up to this (in radians) are part of a curve; sharper ones are a
 *  corner someone drew, which keeps its shape. */
const CORNER = 0.9;
/** How much of each side of a corner its rounding takes. */
const CORNER_ROUND = 6;

const between = (a: InkPoint, b: InkPoint, t: number): InkPoint => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });

/** A stroke as curves: a gentle turn is rounded from the middle of one line
 *  to the middle of the next, as a hand draws it, and a corner only at its
 *  very tip. (Simplifying leaves a box its four corners alone: rounded like
 *  the rest, it would be an egg.) A dot is a curve that goes nowhere. */
export function inkCurves(stroke: InkStroke): InkCurve[] {
  const pts = stroke.points;
  const first = pts[0];
  const last = pts.at(-1);
  if (!first || !last) return [];
  const out: InkCurve[] = [];
  let from = first;
  const line = (to: InkPoint, p: number | undefined) => {
    out.push({ from, by: between(from, to, 0.5), to, width: widthAt(stroke, p) });
    from = to;
  };
  for (let i = 1; i < pts.length - 1; i++) {
    const [a, by, b] = [pts[i - 1]!, pts[i]!, pts[i + 1]!];
    const before = Math.hypot(by.x - a.x, by.y - a.y);
    const after = Math.hypot(b.x - by.x, b.y - by.y);
    if (!before || !after) continue;
    const turn = Math.abs(Math.atan2((by.x - a.x) * (b.y - by.y) - (by.y - a.y) * (b.x - by.x), (by.x - a.x) * (b.x - by.x) + (by.y - a.y) * (b.y - by.y)));
    const reach = turn > CORNER ? CORNER_ROUND : Infinity;
    const start = between(by, a, Math.min(0.5, reach / before));
    const to = between(by, b, Math.min(0.5, reach / after));
    if (Math.hypot(start.x - from.x, start.y - from.y) > 0.01) line(start, by.p);
    out.push({ from, by, to, width: widthAt(stroke, by.p) });
    from = to;
  }
  line(last, last.p);
  return out;
}

const n1 = (n: number) => String(Math.round(n * 10) / 10);
const at = (p: InkPoint) => `${n1(p.x)} ${n1(p.y)}`;
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A stroke as SVG paths: one for each run of the same width. */
function strokePaths(stroke: InkStroke, colour: string): string {
  const runs: { width: string; d: string }[] = [];
  for (const c of inkCurves(stroke)) {
    const width = n1(c.width);
    const last = runs.at(-1);
    const curve = `Q${at(c.by)} ${at(c.to)}`;
    if (last?.width === width) last.d += curve;
    else runs.push({ width, d: `M${at(c.from)}${curve}` });
  }
  const faint = stroke.tool === "highlighter" ? ` stroke-opacity="${HIGHLIGHT_OPACITY}"` : "";
  return runs.map((r) => `<path d="${r.d}" stroke="${escape(colour)}" stroke-width="${r.width}"${faint}/>`).join("");
}

/** Highlighting goes under the pen's ink, whichever was drawn first. */
export const inOrder = (strokes: InkStroke[]) => [...strokes.filter((s) => s.tool === "highlighter"), ...strokes.filter((s) => s.tool === "pen")];

/** The drawing as an SVG picture. `colour`: what each colour's name is here. */
export function inkSvg(source: string, colour: (name: string) => string = lightInk): string {
  const ink = readInk(source);
  const label = escape(ink.name || "Drawing");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${ink.width} ${ink.height}" width="${ink.width / 2}" height="${ink.height / 2}" role="img" aria-label="${label}" fill="none" stroke-linecap="round" stroke-linejoin="round">${inOrder(ink.strokes).map((s) => strokePaths(s, colour(s.colour))).join("")}</svg>`;
}

/** The drawing in plain English (in-words.ts). */
export function inkInWords(source: string): string {
  const { name, strokes, lines } = readInk(source);
  const what = lines ? "Handwriting" : "Drawing";
  const called = lines ? ` on ${lines} ${lines === 1 ? "line" : "lines"}` : name ? ` called ${name.replace(/[.]+$/, "")}` : " with no name";
  if (!strokes.length) return `${what}${called}, with nothing in it.`;
  const colours = [...new Set(strokes.map((s) => s.colour))];
  const said = colours.length > 1 ? `${colours.slice(0, -1).join(", ")} and ${colours.at(-1)}` : (colours[0] ?? "");
  return `${what}${called}, made by hand with ${strokes.length} ${strokes.length === 1 ? "stroke" : "strokes"} in ${said}.`;
}

export const INK_EXAMPLE = [
  "name: Tank and pump",
  "size: 1600 x 600",
  "pen black 4: 120,120 120,440 400,440 400,120",
  "pen blue 4: 120,220 190,208 260,224 330,208 400,220",
  "pen black 4: 400,380 660,380",
  "pen black 4: 860,380 849,430 810,470 760,480 710,470 671,430 660,380 671,330 710,290 760,280 810,290 849,330 860,380",
  "pen black 4: 710,300 860,380 710,460",
  "pen black 4: 860,380 1400,380",
  "pen red 4: 1360,350 1400,380 1360,410",
].join("\n");
