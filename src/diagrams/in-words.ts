// A diagram or chart in plain English, from its source: what it shows for
// someone who can't see how it is drawn (a screen reader, reading aloud).
// One describer per kind: IN_WORDS is typed by DiagramKind, so a new kind
// of diagram doesn't compile until it has its own.
import type { DiagramKind } from "./render";
import { fmt, lines, splitValue } from "./charts";
import { readGrid } from "./grid";
import { lanesInWords } from "./lanes";
import { diffInWords } from "./diff";
import { stackInWords } from "./stack";
import { boardInWords } from "./board";
import { gitgraphInWords } from "./gitgraph";
import { scatterInWords } from "./scatter";
import { inkInWords } from "./ink";
import { markInWords, marksUsed, outsideBraces, readBoxMark, type Marked } from "./marks";

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const list = (items: string[]) => (items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);
const unique = (items: string[]) => [...new Set(items.filter(Boolean))];

interface Arrow {
  from: string;
  to: string;
  label: string;
  dashed: boolean;
}

/** "A -> B -> C: label" as arrows (the label is the last arrow's). */
function arrows(src: string): Arrow[] {
  const out: Arrow[] = [];
  for (const line of lines(src)) {
    if (/^participant\s/i.test(line)) continue;
    const parts = line.split(/\s*(\.\.>|-+>)\s*/);
    if (parts.length < 3) continue;
    let label = "";
    const last = parts[parts.length - 1]!;
    const colon = outsideBraces(last).indexOf(":");
    if (colon >= 0) {
      label = last.slice(colon + 1).trim();
      parts[parts.length - 1] = last.slice(0, colon).trim();
    }
    const name = (p: string) => readBoxMark(p).name;
    for (let i = 0; i + 2 < parts.length; i += 2) {
      out.push({ from: name(parts[i]!), to: name(parts[i + 2]!), label: i + 2 === parts.length - 1 ? label : "", dashed: parts[i + 1] === "..>" });
    }
  }
  return out;
}

/** Each box's status, from "{done}" after its name (the last given), as a
 *  sentence: "!4401 is failed, CI. You are here: !4409." */
function statuses(src: string): string {
  const of = new Map<string, Marked>();
  for (const line of lines(src)) {
    const parts = line.split(/\s*(?:\.\.>|-+>)\s*/);
    const last = parts[parts.length - 1]!;
    const colon = outsideBraces(last).search(/:\s/);
    if (colon >= 0) parts[parts.length - 1] = last.slice(0, colon);
    for (const p of parts) {
      const { name, marked } = readBoxMark(p);
      if (marked) of.set(name, marked);
    }
  }
  const here = [...of].filter(([, m]) => m.mark!.name === "here").map(([n, m]) => (m.rest ? `${n} (${m.rest})` : n));
  const rest = [...of].filter(([, m]) => m.mark!.name !== "here").map(([n, m]) => `${n}: ${markInWords(m)}.`);
  return [...rest, ...(here.length ? [`You are here: ${list(here)}.`] : [])].join(" ");
}

function flow(src: string): string {
  const all = arrows(src);
  const steps = unique(all.flatMap((a) => [a.from, a.to]));
  return [`Flowchart with ${count(steps.length, "step")}.`, ...all.map((a) => `${a.from} goes to ${a.to}${a.label ? `, when ${a.label}` : ""}.`), statuses(src)].join(" ").trim();
}

function state(src: string): string {
  const all = arrows(src);
  const END = "[*]";
  const states = unique(all.flatMap((a) => [a.from, a.to])).filter((s) => s !== END);
  const says = all.map((a) => {
    if (a.from === END) return `It starts at ${a.to}.`;
    if (a.to === END) return `${a.from} is an end state${a.label ? `, reached on ${a.label}` : ""}.`;
    if (a.from === a.to) return `${a.from} stays ${a.from}${a.label ? ` on ${a.label}` : ""}.`;
    return `From ${a.from}, ${a.label || "a step"} goes to ${a.to}.`;
  });
  return [`State machine with ${count(states.length, "state")}: ${list(states)}.`, ...says, statuses(src)].join(" ").trim();
}

function sequence(src: string): string {
  const all = arrows(src);
  const named = lines(src).flatMap((l) => (/^participant\s+(.+)$/i.exec(l)?.[1] ?? "").trim());
  const who = unique([...named, ...all.flatMap((a) => [a.from, a.to])]);
  const says = all.map((a, i) => {
    const what = a.label ? `: ${a.label}` : "";
    if (a.from === a.to) return `${i + 1}. ${a.from} works by itself${what}.`;
    return `${i + 1}. ${a.from} ${a.dashed ? "replies to" : "calls"} ${a.to}${what}.`;
  });
  return [`Sequence of ${count(all.length, "message")} between ${list(who)}.`, ...says].join(" ");
}

function tree(src: string): string {
  const items = src
    .split("\n")
    .filter((l) => l.trim() && !l.trim().startsWith("#"))
    .map((l) => ({ depth: /^\s*/.exec(l.replace(/\t/g, "  "))![0].length, label: l.trim() }));
  const kids = new Map<number, string[]>();
  const roots: string[] = [];
  const open: number[] = [];
  items.forEach((item, i) => {
    while (open.length && items[open[open.length - 1]!]!.depth >= item.depth) open.pop();
    const parent = open[open.length - 1];
    if (parent === undefined) roots.push(item.label);
    else kids.set(parent, [...(kids.get(parent) ?? []), item.label]);
    open.push(i);
  });
  const says = items.flatMap((item, i) => (kids.has(i) ? [`${item.label} holds ${list(kids.get(i)!)}.`] : []));
  return [`Tree of ${count(items.length, "item")}. At the top: ${list(roots)}.`, ...says].join(" ");
}

function layers(src: string): string {
  const rows = lines(src).map((l) => l.split("|").map((p) => p.trim()).filter(Boolean));
  const says = rows.map((r, i) => `${i === 0 ? "At the top" : i === rows.length - 1 ? "At the bottom" : "Below that"}: ${r.length > 1 ? `${list(r)}, side by side` : r[0]}.`);
  return [`Layer diagram with ${count(rows.length, "layer")}, from top to bottom.`, ...says].join(" ");
}

function timeline(src: string): string {
  const events: string[] = [];
  let now = "";
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    const [when, what] = i < 0 ? [line, ""] : [line.slice(0, i).trim(), line.slice(i + 1).trim()];
    if (when.toLowerCase() === "now" && /^[\d.]+$/.test(what)) now = what;
    else events.push(what ? `${when}: ${what}.` : `${when}.`);
  }
  let at = "";
  if (now) {
    const n = Math.floor(Number(now));
    const part = Math.round((Number(now) - n) * 100);
    at = n >= events.length || !part ? `Now is at event ${Math.min(n, events.length)}.` : `Now is past event ${n}, ${part}% of the way to event ${n + 1}.`;
  }
  return [`Timeline of ${count(events.length, "event")}, earliest first.`, ...events, at].filter(Boolean).join(" ");
}

interface Valued {
  label: string;
  value: number;
  rest: string;
  written: string;
}
const valued = (src: string): Valued[] =>
  lines(src).flatMap((l) => {
    const [label, value, rest, written] = splitValue(l);
    return value === null ? [] : [{ label, value, rest, written }];
  });
const amount = (v: Valued) => `${v.written}${v.rest ? ` ${v.rest}` : ""}`;

function bars(what: string, part: string) {
  return (src: string): string => {
    const all = valued(src);
    if (!all.length) return `${what} with nothing in it.`;
    const sorted = [...all].sort((a, b) => b.value - a.value);
    const [most, least] = [sorted[0]!, sorted[sorted.length - 1]!];
    const total = all.reduce((t, v) => t + v.value, 0);
    const share = (v: Valued) => (part === "part" && total > 0 ? `, ${Math.round((v.value / total) * 100)}% of the whole` : "");
    return [
      `${what} with ${count(all.length, part)}.`,
      all.length > 1 ? `The largest is ${most.label} at ${amount(most)}; the smallest is ${least.label} at ${amount(least)}.` : "",
      ...sorted.map((v) => `${v.label}: ${amount(v)}${share(v)}.`),
    ]
      .filter(Boolean)
      .join(" ");
  };
}

function progress(src: string): string {
  const says = lines(src).map((l) => {
    const i = l.lastIndexOf(":");
    if (i < 0) return `${l}.`;
    const [label, value] = [l.slice(0, i).trim(), l.slice(i + 1).trim()];
    const done = /^(\d+(?:[.,]\d+)?)\s*\/\s*(\d+(?:[.,]\d+)?)\s*(.*)$/.exec(value);
    return done ? `${label}: ${done[1]} of ${done[2]}${done[3] ? ` ${done[3]}` : ""} done.` : `${label}: ${value} done.`;
  });
  return [`Progress of ${count(says.length, "thing")}.`, ...says].join(" ");
}

/** "x: a, b" then "Name: 1, 2" rows. */
function grid(src: string): { xs: string[]; rows: { name: string; values: number[] }[] } {
  let xs: string[] = [];
  const rows: { name: string; values: number[] }[] = [];
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const name = line.slice(0, i).trim();
    const cells = line.slice(i + 1).split(",").map((c) => c.trim());
    if (name.toLowerCase() === "x") xs = cells;
    else rows.push({ name, values: cells.map((c) => Number(c.replace(/[^\d.eE+-]/g, ""))).filter((n) => !Number.isNaN(n)) });
  }
  return { xs, rows };
}

function line(src: string): string {
  const { xs, rows } = grid(src);
  const says = rows.map((r) => {
    if (!r.values.length) return `${r.name} has no values.`;
    const [first, last] = [r.values[0]!, r.values[r.values.length - 1]!];
    const max = Math.max(...r.values);
    const trend = last > first ? "rises" : last < first ? "falls" : "ends where it began, going";
    const peak = max !== first && max !== last ? `, with a high of ${fmt(max)} at ${xs[r.values.indexOf(max)] ?? "its peak"}` : "";
    return `${r.name} ${trend} from ${fmt(first)} to ${fmt(last)}${peak}.`;
  });
  const across = xs.length ? ` over ${count(xs.length, "point")}, from ${xs[0]} to ${xs[xs.length - 1]}` : "";
  return [`Line chart with ${count(rows.length, "line")}${across}.`, ...says].join(" ");
}

function heatmap(src: string): string {
  const { xs, rows } = grid(src);
  const cells = rows.flatMap((r) => r.values.map((v, i) => ({ v, row: r.name, col: xs[i] ?? `column ${i + 1}` })));
  if (!cells.length) return "Heatmap with nothing in it.";
  const most = cells.reduce((a, b) => (b.v > a.v ? b : a));
  const least = cells.reduce((a, b) => (b.v < a.v ? b : a));
  const says = rows.map((r) => `${r.name}: ${r.values.map((v, i) => `${xs[i] ?? i + 1} ${fmt(v)}`).join(", ")}.`);
  return [`Heatmap of ${count(rows.length, "row")} by ${count(xs.length, "column")}.`, `The highest is ${fmt(most.v)}, for ${most.row} at ${most.col}; the lowest is ${fmt(least.v)}, for ${least.row} at ${least.col}.`, ...says].join(" ");
}

function gridChart(src: string): string {
  const { xs, rows } = readGrid(src);
  if (!rows.length) return "Grid with nothing in it.";
  const cells = rows.flatMap((r) => r.cells);
  const used = marksUsed(cells);
  const counts = used.length ? ` ${list(used.map(({ mark, said }) => `${cells.filter((c) => c.mark === mark).length} ${said}`))}.` : "";
  const says = rows.map((r) => `${r.name}: ${r.cells.map((c, i) => `${xs[i] ? `${xs[i]} ` : ""}${markInWords(c) || "empty"}`).join("; ")}.`);
  return [`Grid of ${count(rows.length, "row")} by ${count(Math.max(xs.length, ...rows.map((r) => r.cells.length)), "column")}.${counts}`, ...says].join(" ");
}

export const IN_WORDS: Record<DiagramKind, (source: string) => string> = {
  flow,
  state,
  sequence,
  tree,
  layers,
  timeline,
  events: timeline,
  bar: bars("Bar chart", "bar"),
  line,
  heatmap,
  progress,
  treemap: bars("Proportional rectangles", "part"),
  grid: gridChart,
  lanes: lanesInWords,
  diff: diffInWords,
  stack: stackInWords,
  board: boardInWords,
  gitgraph: gitgraphInWords,
  scatter: scatterInWords,
  drawing: inkInWords,
};

/** A diagram of `kind` in plain English. */
export const diagramInWords = (kind: DiagramKind, source: string): string => IN_WORDS[kind](source).replace(/\s+/g, " ").trim();
