// Lanes: one row per lane (a session, a person, a machine) with spans and
// points along one shared time axis, and where "now" is. For where time
// went, what ran at once, and the gap between two things happening.
//
//   x: 10:00-13:30
//   tagger: 10:05-10:50, 12:40-13:20
//   Ben QA: 11:48-12:24, 12:24 failed
//   now: 13:28
//
// A time is a clock time (13:28), a date (2026-12-09) or a plain number,
// the same kind throughout. An item is a span "start-end" or a point
// "time", either followed by a status word (marks.ts): a point is drawn as
// its mark (● without one), a span as █ (░ while waiting). Words after
// that are the item's label, said in plain English but not drawn.

import { strWidth } from "./canvas";
import { fmt, lines } from "./charts";
import { readMark, markKey, type Marked } from "./marks";

export const LANES_WIDTH = 80;
const MAX_PLOT = 60;
const MIN_PLOT = 24;

type TimeKind = "clock" | "date" | "number";
interface Time { kind: TimeKind; v: number }

const T = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}|\d+(?:\.\d+)?)`;
const SPAN = new RegExp(`^${T}\\s*(?:-|–|to)\\s*${T}(?=\\s|$)\\s*(.*)$`, "i");
const POINT = new RegExp(`^${T}(?=\\s|$)\\s*(.*)$`);
const DAY = 86400000;

function readTime(s: string): Time | null {
  let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) {
    const t = Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!);
    return Number.isNaN(t) ? null : { kind: "date", v: t / DAY };
  }
  m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (m) return +m[2]! < 60 ? { kind: "clock", v: +m[1]! * 60 + +m[2]! } : null;
  return /^\d+(?:\.\d+)?$/.test(s) ? { kind: "number", v: +s } : null;
}

const two = (n: number) => String(n).padStart(2, "0");
function writeTime(kind: TimeKind, v: number): string {
  if (kind === "clock") return `${two(Math.floor(v / 60))}:${two(Math.round(v % 60))}`;
  if (kind === "date") return new Date(Math.round(v) * DAY).toISOString().slice(0, 10);
  return fmt(v);
}

/** A length of time in words: "1 h 25 min", "3 days", "4.5". */
export function lengthInWords(kind: TimeKind, v: number): string {
  if (kind === "clock") {
    const h = Math.floor(v / 60), m = Math.round(v % 60);
    return [h ? `${h} h` : "", m || !h ? `${m} min` : ""].filter(Boolean).join(" ");
  }
  if (kind === "date") return `${fmt(v)} day${v === 1 ? "" : "s"}`;
  return fmt(v);
}

export interface Item {
  from: number;
  /** The end of a span; a point has none. */
  to: number | null;
  marked: Marked;
  /** The item as written, for warnings. */
  text: string;
}
export interface Lane { name: string; items: Item[] }

export interface Lanes {
  kind: TimeKind;
  lanes: Lane[];
  range: [number, number] | null;
  now: number | null;
  /** Things in the source that couldn't be read. */
  problems: string[];
}

export function readLanes(src: string): Lanes {
  const kinds = new Set<TimeKind>();
  const problems: string[] = [];
  const time = (s: string, where: string) => {
    const t = readTime(s);
    if (!t) problems.push(`“${s}” in ${where} isn't a time: write 13:28, 2026-12-09 or a number.`);
    else kinds.add(t.kind);
    return t;
  };
  const lanes: Lane[] = [];
  let range: [number, number] | null = null;
  let now: number | null = null;
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    // A clock time's colon isn't the name's: "now 13:28" has no name.
    if (i < 0 || /^\d{1,2}$/.test(line.slice(0, i).trim())) continue;
    const name = line.slice(0, i).trim();
    const rest = line.slice(i + 1).trim();
    if (/^x$/i.test(name)) {
      if (!rest) continue;
      const m = SPAN.exec(rest);
      const [a, b] = m ? [time(m[1]!, "x"), time(m[2]!, "x")] : [null, null];
      if (!m) problems.push(`x should be a range, “10:00-13:30”: “${rest}”.`);
      else if (a && b) range = [a.v, b.v];
      continue;
    }
    if (/^now$/i.test(name)) {
      const t = time(rest, "now");
      if (t) now = t.v;
      continue;
    }
    const lane: Lane = { name, items: [] };
    for (const text of rest.split(",").map((s) => s.trim()).filter(Boolean)) {
      const s = SPAN.exec(text);
      if (s) {
        const [a, b] = [time(s[1]!, `“${name}”`), time(s[2]!, `“${name}”`)];
        if (!a || !b) continue;
        if (b.v < a.v) problems.push(`“${text}” in “${name}” ends before it starts.`);
        lane.items.push({ from: Math.min(a.v, b.v), to: Math.max(a.v, b.v), marked: readMark(s[3]!), text });
        continue;
      }
      const p = POINT.exec(text);
      const a = p ? time(p[1]!, `“${name}”`) : null;
      if (!p) problems.push(`“${text}” in “${name}” isn't a time or a span: write 12:24 or 10:05-10:50.`);
      if (a) lane.items.push({ from: a.v, to: null, marked: readMark(p![2]!), text });
    }
    lanes.push(lane);
  }
  if (kinds.size > 1) problems.push(`Times are of different kinds (${[...kinds].join(", ")}): use clock times, dates or numbers throughout.`);
  return { kind: [...kinds][0] ?? "number", lanes, range, now, problems };
}

/** Steps between ticks that read well, for each kind of time. */
const STEPS: Record<TimeKind, number[]> = {
  clock: [5, 10, 15, 30, 60, 120, 180, 240, 360, 720],
  date: [1, 2, 7, 14, 28],
  number: [],
};
function niceSteps(span: number): number[] {
  const out: number[] = [];
  for (let e = Math.floor(Math.log10(span || 1)) - 2; e <= Math.ceil(Math.log10(span || 1)) + 1; e++) for (const f of [1, 2, 5]) out.push(f * 10 ** e);
  return out;
}

interface Axis { lo: number; hi: number; ticks: number[] }

function axisOf(l: Lanes, plot: number): Axis | null {
  const all = l.lanes.flatMap((x) => x.items.flatMap((i) => (i.to === null ? [i.from] : [i.from, i.to])));
  if (l.now !== null) all.push(l.now);
  if (!all.length && !l.range) return null;
  let lo = l.range?.[0] ?? Math.min(...all);
  let hi = l.range?.[1] ?? Math.max(...all);
  if (hi <= lo) hi = lo + (l.kind === "clock" ? 60 : 1);
  const span = hi - lo;
  const labelW = strWidth(writeTime(l.kind, hi)) + 2;
  const steps = l.kind === "number" ? niceSteps(span) : STEPS[l.kind];
  const step = steps.find((s) => span / s <= 8 && (s / span) * plot >= labelW) ?? steps[steps.length - 1]!;
  if (l.kind === "date" && span > 60) {
    const months = [1, 2, 3, 6, 12].find((m) => span / (m * 30.4) <= 8 && ((m * 30.4) / span) * plot >= labelW) ?? 12;
    return monthAxis(lo, hi, months, !l.range);
  }
  // Day 4 after 1970-01-01 was a Monday: weeks start on Mondays.
  const base = l.kind === "date" && step % 7 === 0 ? 4 : 0;
  if (!l.range) {
    lo = Math.floor((lo - base) / step) * step + base;
    hi = Math.max(lo + step, Math.ceil((hi - base) / step) * step + base);
  }
  const ticks: number[] = [];
  for (let t = Math.ceil((lo - base) / step - 1e-9) * step + base; t <= hi + 1e-9; t += step) ticks.push(t);
  return { lo, hi, ticks };
}

/** Ticks on the 1st of every `months` months; widened to whole months
 *  when the range wasn't given. */
function monthAxis(lo: number, hi: number, months: number, widen: boolean): Axis {
  const day = (y: number, m: number) => Date.UTC(y, m, 1) / DAY;
  const d0 = new Date(lo * DAY);
  let [y, m] = [d0.getUTCFullYear(), Math.floor(d0.getUTCMonth() / months) * months];
  if (widen) lo = day(y, m);
  const ticks: number[] = [];
  for (let t = day(y, m); t <= hi + 1e-9 || (widen && ticks.length < 2); t = day(y, m)) {
    if (t >= lo - 1e-9) ticks.push(t);
    m += months;
  }
  if (widen) hi = Math.max(hi, ticks[ticks.length - 1]!);
  return { lo, hi, ticks };
}

function layout(src: string) {
  const l = readLanes(src);
  const nameW = Math.max(0, ...l.lanes.map((x) => strWidth(x.name)));
  // The last tick's label hangs past the plot's end.
  const hang = strWidth(writeTime(l.kind, 0)) - 1;
  const plot = Math.max(MIN_PLOT, Math.min(MAX_PLOT, LANES_WIDTH - nameW - 2 - hang));
  return { l, nameW, plot, hang, axis: axisOf(l, plot) };
}

export function lanesChart(src: string): string {
  const { l, nameW, plot, hang, axis } = layout(src);
  if (!l.lanes.length || !axis) return "";
  const left = nameW + 2;
  const W = left + plot + hang;
  const col = (t: number) => left + Math.max(0, Math.min(plot - 1, Math.round(((t - axis.lo) / (axis.hi - axis.lo)) * (plot - 1))));
  const blank = () => Array.from({ length: W }, () => " ");
  const rows: string[][] = [];

  // Tick labels, each starting at its tick, moved left where it would run off.
  const head = blank();
  let free = 0;
  for (const t of axis.ticks) {
    const text = writeTime(l.kind, t);
    const at = col(t);
    if (at < free) continue;
    [...text].forEach((ch, i) => (head[at + i] = ch));
    free = at + strWidth(text) + 1;
  }
  rows.push(head);

  for (const lane of l.lanes) {
    const r = blank();
    [...lane.name].forEach((ch, i) => (r[i] = ch));
    for (const it of lane.items) {
      if (it.to === null) continue;
      const fill = it.marked.mark?.name === "waiting" ? "░" : "█";
      const [a, b] = [col(it.from), Math.max(col(it.from), col(it.to) - 1)];
      for (let c = a; c <= b; c++) r[c] = fill;
    }
    for (const it of lane.items) if (it.to === null) r[col(it.from)] = it.marked.mark?.glyph ?? "●";
    rows.push(r);
  }
  // The ticks show through where nothing is drawn, and so does now.
  for (const t of axis.ticks) for (const r of rows.slice(1)) if (r[col(t)] === " ") r[col(t)] = "┆";
  // An item's label goes beside it where the lane is empty: after it, or
  // else before it. One that doesn't fit is only in the plain English.
  l.lanes.forEach((lane, li) => {
    const r = rows[li + 1]!;
    const open = (a: number, b: number) => a >= left && b < W && r.slice(a, b + 1).every((ch) => ch === " " || ch === "┆");
    for (const it of lane.items) {
      const text = it.marked.rest;
      if (!text) continue;
      const w = strWidth(text);
      const [a, b] = [col(it.from), it.to === null ? col(it.from) : Math.max(col(it.from), col(it.to) - 1)];
      const at = open(b + 1, b + w + 2) ? b + 2 : open(a - w - 2, a - 1) ? a - w - 1 : -1;
      if (at >= 0) [...text].forEach((ch, i) => (r[at + i] = ch));
    }
  });
  if (l.now !== null) {
    const c = col(l.now);
    for (const r of rows.slice(1)) if (r[c] === " " || r[c] === "┆") r[c] = "│";
    const under = blank();
    under[c] = "▲";
    rows.push(under);
    const words = `now ${writeTime(l.kind, l.now)}`;
    const said = blank();
    const label = c - strWidth(words) - 1 >= left ? `${words} ─┘` : `└─ ${words}`;
    const at = c - strWidth(words) - 1 >= left ? c - strWidth(words) - 2 : c;
    [...label].forEach((ch, i) => (said[at + i] = ch));
    rows.push(said);
  }
  const out = rows.map((r) => r.join("").trimEnd());
  const key = markKey(l.lanes.flatMap((x) => x.items.map((i) => i.marked)));
  if (key) out.push("", key);
  return out.join("\n");
}

export function lanesWarnings(src: string): string[] {
  const { l, nameW } = layout(src);
  const out = [...l.problems];
  if (!l.lanes.length) out.push("No lanes: add a line like “Build: 10:05-10:50, 12:40-13:20”.");
  if (nameW + 2 + MIN_PLOT > LANES_WIDTH) out.push(`The lane names are too long to fit ${LANES_WIDTH} characters: shorten them to ${LANES_WIDTH - 2 - MIN_PLOT} or fewer.`);
  if (l.range) {
    const [lo, hi] = l.range;
    const out_ = l.lanes.flatMap((x) => x.items.filter((i) => i.from < lo || (i.to ?? i.from) > hi).map((i) => `“${i.text}” in “${x.name}”`));
    if (out_.length) out.push(`${out_.join(", ")} ${out_.length === 1 ? "is" : "are"} outside x, drawn at its edge.`);
  }
  return out;
}

/** Lanes in plain English. */
export function lanesInWords(src: string): string {
  const l = readLanes(src);
  if (!l.lanes.length) return "Lanes chart with nothing in it.";
  const w = (v: number) => writeTime(l.kind, v);
  const says = l.lanes.map((lane) => {
    const items = lane.items.map((i) => {
      const what = [i.marked.mark ? i.marked.word.toLowerCase() : "", i.marked.rest].filter(Boolean).join(", ");
      return (i.to === null ? `at ${w(i.from)}` : `${w(i.from)} to ${w(i.to)}`) + (what ? ` (${what})` : "");
    });
    const total = lane.items.reduce((n, i) => n + (i.to === null ? 0 : i.to - i.from), 0);
    const all = total ? `, ${lengthInWords(l.kind, total)} in all` : "";
    return items.length ? `${lane.name}: ${items.join(", ")}${all}.` : `${lane.name}: nothing.`;
  });
  const now = l.now !== null ? ` Now is ${w(l.now)}.` : "";
  return [`Lanes chart with ${l.lanes.length} lane${l.lanes.length === 1 ? "" : "s"}.`, ...says].join(" ") + now;
}
