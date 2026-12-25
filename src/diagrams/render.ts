// Text-to-diagram renderers. Each takes a small, forgiving source language and
// returns box-drawing art that lines up in any monospace font.

import { Canvas, strWidth } from "./canvas";
import { treemap, treemapWarnings } from "./treemap";
import { gridChart, gridWarnings } from "./grid";
import { lanesChart, lanesWarnings } from "./lanes";
import { diffChart, diffWarnings } from "./diff";
import { stackChart, stackWarnings } from "./stack";
import { boardChart, boardWarnings } from "./board";
import { gitgraphChart, gitgraphWarnings } from "./gitgraph";
import { scatterChart, scatterWarnings } from "./scatter";
import { INK_EXAMPLE, inkArt, inkWarnings } from "./ink";
import { borderOf, markKey, markedLabel, outsideBraces, readBoxMark, type Marked } from "./marks";
import { barChart, barWarnings, heatChart, heatWarnings, lineChart, lineWarnings, progressChart, progressWarnings } from "./charts";

export type DiagramKind = "flow" | "state" | "sequence" | "tree" | "layers" | "timeline" | "bar" | "line" | "progress" | "events" | "heatmap" | "treemap" | "grid" | "lanes" | "diff" | "stack" | "board" | "gitgraph" | "scatter" | "drawing";

export interface KindInfo {
  kind: DiagramKind;
  name: string;
  help: string;
  example: string;
}

export const KINDS: KindInfo[] = [
  {
    kind: "flow",
    name: "Flowchart",
    help: "One arrow per line: A -> B. Chain them: A -> B -> C. Label the last arrow with  : text. A status in braces after a box marks it: B {done}, C {failed: CI}, D {here}.",
    example: "Request -> Cache hit?\nCache hit? -> Return cached: yes\nCache hit? -> Query DB: no\nQuery DB -> Store in cache -> Return cached",
  },
  {
    kind: "state",
    name: "State machine",
    help: "One transition per line: A -> B: event. [*] -> A makes A the start state; A -> [*] makes A an end state. A -> A: event loops on A. Arrows back to an earlier state point up, and an arrow and its reverse are one two-way line. A status in braces after a state marks it: Running {here}.",
    example: "[*] -> Idle\nIdle -> Running: start\nRunning -> Paused: pause\nPaused -> Running: resume\nRunning -> Running: tick\nRunning -> Idle: stop\nRunning -> [*]: crash",
  },
  {
    kind: "sequence",
    name: "Sequence",
    help: "A -> B: message   ·   A ..> B: reply (dashed)   ·   A -> A: self call   ·   columns follow first mention; list \"participant Name\" lines first to set the order",
    example: "Browser -> API: POST /mask\nAPI -> Worker: enqueue job\nWorker -> Worker: mask rows\nWorker ..> API: done\nAPI ..> Browser: 202 Accepted",
  },
  {
    kind: "tree",
    name: "Tree",
    help: "One item per line; indent children with spaces or tabs.",
    example: "datamasque/\n  agent/\n    masking/\n    connectors/\n  admin-frontend/\n  docs/",
  },
  {
    kind: "layers",
    name: "Layers",
    help: "One layer per line, top to bottom: a stack of a system's layers, each box on the one below (not steps: use flow for those, nor ranges along an axis: use timeline). Split a layer into side-by-side boxes with  |",
    example: "Browser\nAPI gateway\nAuth | Masking | Reports\nPostgres",
  },
  {
    kind: "timeline",
    name: "Timeline",
    help: "when: what — one event per line.",
    example: "2026-09: Spike started\n2026-10: Prototype demo\n2026-11: Decision\n2027-01: GA",
  },
  {
    kind: "events",
    name: "Timeline across",
    help: "when: what — one event per line, drawn left to right along a line: the when above it, the what under it. Optionally now: 2.4 to show where you are (past the 2nd event, 40% of the way to the 3rd).",
    example: "2026-09: Spike started\n2026-10: Prototype demo\n2026-11: Decision\n2027-01: GA\nnow: 2.4",
  },
  {
    kind: "bar",
    name: "Bar chart",
    help: "Label: value — one bar per line. A unit after the number is shown (Postgres: 120 ms).",
    example: "Postgres: 120 ms\nMySQL: 95 ms\nSQL Server: 140 ms\nOracle: 60 ms",
  },
  {
    kind: "line",
    name: "Line chart",
    help: "x: the x values, comma-separated, spaced evenly in their order whatever their values. Then one series per line — Name: y1, y2, … (one y per x).",
    example: "x: 1, 2, 4, 8, 16\nMeasured: 1, 1.9, 3.4, 5.8, 8.1\nIdeal: 1, 2, 4, 8, 16",
  },
  {
    kind: "heatmap",
    name: "Heatmap",
    help: "x: the columns, comma-separated. Then one row per line — Name: v1, v2, … (one number per column). The darker the cell, the larger the number.",
    example: "x: 9am, 12pm, 3pm, 6pm, 9pm\nMon: 3, 8, 12, 9, 2\nTue: 4, 9, 14, 11, 3\nWed: 2, 7, 10, 8, 1\nSat: 0, 2, 5, 9, 12",
  },
  {
    kind: "progress",
    name: "Progress",
    help: "Label: 60% or Label: 3/5 — one bar per line, each out of its own total. Words after the value are shown (Build: 3/5 tasks).",
    example: "Design: 100%\nBuild: 7/10 tasks\nTest: 25%\nRelease: 0%",
  },
  {
    kind: "treemap",
    name: "Proportional rectangles",
    help: "Label: value — one part per line. One rectangle is divided among the parts, each part's area in proportion to its value (a treemap): for the parts of a whole. A unit after the number is shown (Rust: 120 kloc).",
    example: "Rust: 120 kloc\nTypeScript: 85 kloc\nPython: 40 kloc\nSQL: 22 kloc\nShell: 12 kloc",
  },
  {
    kind: "grid",
    name: "Grid",
    help: "x: the columns, comma-separated. Then one row per line — Name: cell, cell, … (one cell per column; | between cells when a cell has a comma). A cell is a few words; one starting with a status (done, failed, waiting, warning, here, or - for not run) is drawn as ✓ ✗ ◌ ! ▶ ·, with a key underneath.",
    example: "x: 5b3540be, 2a0492d9, 79967b8f\nUnit tests: done 76, done 76, done 76\nFile tasks: done 67, failed 65/67, done 67\nIntegration: -, waiting, done",
  },
  {
    kind: "lanes",
    name: "Lanes",
    help: "One lane per line — Name: items, comma-separated. An item is a span (10:05-10:50) or a point (12:24), optionally followed by a status (done, failed, waiting, here…): a point is drawn as its mark, a waiting span as ░. Times are clock times, dates (2026-12-09) or numbers. Optionally x: 10:00-13:30 for the range, and now: 13:28 to show where you are.",
    example: "x: 10:00-13:30\nPlanning: 10:05-10:30, 13:00-13:20\nBuild: 10:30-11:45\nReview: 11:45-12:30 waiting, 12:30 done\nnow: 13:10",
  },
  {
    kind: "diff",
    name: "Before and after",
    help: "One pair per line — before => after. Drawn side by side with the words that changed underlined on each side (one above the other, − and +, when too wide). Nothing before => is something added; nothing after it, something taken away.",
    example: "expected a string, got int => expected a string, got number\nunknown key ['ref'] => unknown key [\"ref\"]\nRetry => Retry",
  },
  {
    kind: "stack",
    name: "Stacked bars",
    help: "One bar per line — Label: part value, part value, … with a unit after the last if you like (Disk: Docker 40, cargo 23, free 7 GB). Each bar is split into its parts, all bars on one scale, each part shaded the same in every bar and named underneath. A bar of one number has no parts. Optionally target: 0.954 for a line where the bars should reach.",
    example: "Monday: tickets 5, meetings 2, other 1 h\nTuesday: tickets 3, meetings 4, other 1 h\nWednesday: tickets 6, meetings 1 h\ntarget: 6",
  },
  {
    kind: "board",
    name: "Board",
    help: "One column per line — Name: card, card, … A card's words from \" @\" on go on its second line (who has it: DM-5714 @dm-5714). A status at its start marks it (failed DM-5714); here draws it double, and none (nobody on it) dashed.",
    example: "Coding: DM-5714 @dm-5714, none DM-5910\nCode Review: DM-5718 @dm-5718\nIn Test:\nWaiting Merge: DM-6037 @dm-6038",
  },
  {
    kind: "gitgraph",
    name: "Git graph",
    help: "One branch per line — Name: items, comma-separated. An item is a commit's name (not drawn: something to refer to), from X (the branch starts at commit X), merge X (a merge bringing in X), ... (commits not shown), here (where you are) or (words) written after the branch's end.",
    example: "release: r1, r2, r3\nDM-5718: from r1, a, merge r2, b, merge r3, here",
  },
  {
    kind: "scatter",
    name: "Scatter chart",
    help: "x: what runs across, y: what runs up, then one point per line — Name: x, y. Each point is drawn as a letter, named in a key underneath with its values. For trade-offs: cost against gain.",
    example: "x: share of words read %\ny: score\nNo GLiNER: 0, 0.892\nWhere unsure: 61, 0.907\nEverywhere: 100, 0.911",
  },
  {
    kind: "drawing",
    name: "Drawing",
    help: "Drawn by hand in the app, one stroke per line: tool colour width: x,y x,y … The tool is pen or highlighter; the colour black, grey, blue, red, green, orange, purple or yellow. A point may end with how hard the pen pressed, 0 to 100 (x,y,60). First, name: what it shows, and size: 1600 x 600. Handwriting has lines: 2 (how many ruled lines) in place of a name.",
    example: INK_EXAMPLE,
  },
];

const lines = (src: string) =>
  src
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() && !l.trim().startsWith("#"));

/** Split "X: label" on the first ": " (a colon followed by a space). A
 *  colon with nothing after it is an empty label, not part of the name. */
function splitLabel(s: string): [string, string] {
  if (/:\s*$/.test(s) && !/:\s/.test(outsideBraces(s).replace(/:\s*$/, ""))) return [s.replace(/:\s*$/, "").trim(), ""];
  const i = outsideBraces(s).search(/:\s/);
  return i < 0 ? [s.trim(), ""] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
}

export function render(kind: DiagramKind, src: string): string {
  switch (kind) {
    case "flow": return flowchart(src);
    case "state": return stateDiagram(src);
    case "sequence": return sequence(src);
    case "tree": return tree(src);
    case "layers": return layers(src);
    case "timeline": return timeline(src);
    case "events": return eventsAcross(src);
    case "bar": return barChart(src);
    case "line": return lineChart(src);
    case "progress": return progressChart(src);
    case "heatmap": return heatChart(src);
    case "treemap": return treemap(src);
    case "grid": return gridChart(src);
    case "lanes": return lanesChart(src);
    case "diff": return diffChart(src);
    case "stack": return stackChart(src);
    case "board": return boardChart(src);
    case "gitgraph": return gitgraphChart(src);
    case "scatter": return scatterChart(src);
    case "drawing": return inkArt(src);
  }
}

// ---------------------------------------------------------------- flowchart

/** A box, a routing point of a long arrow (dummy), or a state machine's
 *  start (●) or end (◉). `h`: rows high; a box grows past three for the
 *  arrows that join it at the side (state machines). */
interface FNode { id: number; label: string; dummy: boolean; kind: "box" | "dummy" | "start" | "end"; layer: number; w: number; x: number; h: number }
/** An arrow. In a state machine an arrow back up is flipped to point down
 *  while the layout is made (`up`: its head is at the upper box), and an
 *  arrow with its exact reverse is one line (`both`, the reverse's label in
 *  `upLabel`). Once split into one-layer pieces, those are `special`, with a
 *  head drawn at the top of the first piece and (both) the bottom of the last. */
interface FEdge { from: number; to: number; label: string; up?: boolean; both?: boolean; upLabel?: string; special?: boolean; headTop?: boolean; headBottom?: boolean }

export function flowchart(src: string): string {
  return flowchartReport(src).art;
}

/** A state machine: a flowchart with [*] as the start (●) or an end (◉).
 *  (Both draw arrows back up, loops and two-way lines the same way.) */
export function stateDiagram(src: string): string {
  return flowchartReport(src, true).art;
}

/** Problems a reader of the source would want to know about: arrow labels
 *  the layout had no room to show. */
/** Arrows people type that the diagrams don't read: -> and ..> are the ones. */
const ARROW_TYPO = /-->|=>|→|⇒|<-|—>|–>/;

export function diagramWarnings(kind: DiagramKind, src: string): string[] {
  if (kind === "bar") return barWarnings(src);
  if (kind === "line") return lineWarnings(src);
  if (kind === "progress") return progressWarnings(src);
  if (kind === "heatmap") return heatWarnings(src);
  if (kind === "treemap") return treemapWarnings(src);
  if (kind === "grid") return gridWarnings(src);
  if (kind === "lanes") return lanesWarnings(src);
  if (kind === "diff") return diffWarnings(src);
  if (kind === "stack") return stackWarnings(src);
  if (kind === "board") return boardWarnings(src);
  if (kind === "gitgraph") return gitgraphWarnings(src);
  if (kind === "scatter") return scatterWarnings(src);
  if (kind === "tree") return treeWarnings(src);
  if (kind === "drawing") return inkWarnings(src);
  if (kind === "events") {
    const w = Math.max(0, ...eventsAcross(src).split("\n").map(strWidth));
    return lines(src)
      .flatMap((l, i) => (/:\s/.test(l) || /^now\s*:/i.test(l.trim()) ? [] : [`Line ${i + 1} (“${l.trim()}”) has no “when: what”, so it's drawn as a date with nothing happening.`]))
      .concat(eventsNowWarnings(src))
      .concat(w > 80 ? [`The timeline is ${w} characters wide, wider than most windows (80): shorten the labels, or use the up-and-down Timeline (timeline).`] : []);
  }
  if (kind === "timeline")
    return lines(src).flatMap((l, i) => (/:\s/.test(l) ? [] : [`Line ${i + 1} (“${l.trim()}”) has no “when: what”, so it's drawn as a date with nothing happening.`]));
  if (kind !== "flow" && kind !== "state" && kind !== "sequence") return [];
  // Something like an arrow that isn't one is drawn as a box's name, and
  // nothing else would say so.
  const typos = lines(src).flatMap((l, i) => {
    const m = ARROW_TYPO.exec(l);
    return m ? [`Line ${i + 1}: “${m[0]}” isn't an arrow the diagram reads, so “${l.trim()}” isn't drawn as you meant. Write ->${kind === "sequence" ? " (or ..> for a dashed reply)" : ""}.`] : [];
  });
  // An arrow with nothing at one end draws only the other end, alone.
  for (const [i, l] of lines(src).entries()) if (/^\s*(->|\.\.>)|(->|\.\.>)\s*(:.*)?$/.test(l)) typos.push(`Line ${i + 1} (“${l.trim()}”) has an arrow with nothing at one end, so only the other end is drawn.`);
  if (kind === "sequence") return typos;
  return typos.concat(flowchartReport(src, kind === "state").lost.map((l) => `The label “${l}) couldn't be shown: a box has room for labels on two incoming arrows (an arrow whose box has no other arrow has its label on its own line instead). Drop or shorten a label, or give that arrow its own box. (Arrows between the same two boxes are combined into one, with all their labels.)`));
}

function flowchartReport(src: string, states = false): { art: string; lost: string[] } {
  const nodes: FNode[] = [];
  const byLabel = new Map<string, FNode>();
  const node = (label: string, dummy = false, kind: FNode["kind"] = dummy ? "dummy" : "box") => {
    const key = kind === "start" || kind === "end" ? `\u0000${kind}` : label;
    const existing = !dummy && byLabel.get(key);
    if (existing) return existing;
    const n: FNode = { id: nodes.length, label, dummy, kind, layer: 0, w: kind === "box" ? strWidth(label) + 4 : 1, x: 0, h: 3 };
    nodes.push(n);
    if (!dummy) byLabel.set(key, n);
    return n;
  };

  // A box's status, from "{done}" after its name; the last one given counts.
  const marks = new Map<number, Marked>();
  const markedNode = (p: string) => {
    const { name, marked } = readBoxMark(p);
    const n = node(name);
    if (marked) marks.set(n.id, marked);
    return n;
  };

  let edges: FEdge[] = [];
  for (const line of lines(src)) {
    const parts = line.split(/\s*->\s*/);
    let label = "";
    if (parts.length > 1) [parts[parts.length - 1], label] = splitLabel(parts[parts.length - 1]);
    // In a state machine, [*] first is the start and [*] last an end.
    const named = parts.filter(Boolean).map((p) => p.trim());
    const ns = named.map((p, i) => (states && p === "[*]" && (i === 0 || i === named.length - 1) ? node("", false, i === 0 ? "start" : "end") : markedNode(p)));
    for (let i = 0; i + 1 < ns.length; i++) {
      edges.push({ from: ns[i].id, to: ns[i + 1].id, label: i + 2 === ns.length ? label : "" });
    }
  }
  if (nodes.length === 0) return { art: "", lost: [] };
  for (const [id, m] of marks) {
    const n = nodes[id]!;
    n.label = markedLabel(n.label, m);
    n.w = strWidth(n.label) + 4;
  }
  // Several arrows between the same two boxes are one arrow, labelled with
  // all their labels ("punctuation, space, unassigned").
  {
    const merged: FEdge[] = [];
    for (const e of edges) {
      const same = merged.find((m) => m.from === e.from && m.to === e.to);
      if (!same) merged.push({ ...e });
      else if (e.label && !same.label.split(", ").includes(e.label)) same.label = same.label ? `${same.label}, ${e.label}` : e.label;
    }
    edges = merged;
  }

  // Break cycles: DFS in order of appearance. A flowchart lists the arrows
  // that point back up under the drawing. A state machine keeps them, flipped
  // to point down while boxes are put in rows and ordered, so they count in
  // the crossings like any other, and draws them pointing up; an arrow and
  // its exact reverse are one line with a head at each end. A loop (A -> A)
  // goes on its box's side.
  const out = (id: number) => edges.filter((e) => e.from === id);
  const state = new Map<number, 1 | 2>();
  const back = new Set<FEdge>();
  const dfs = (id: number) => {
    state.set(id, 1);
    for (const e of out(id)) {
      const s = state.get(e.to);
      if (s === 1 || e.to === e.from) back.add(e);
      else if (!s) dfs(e.to);
    }
    state.set(id, 2);
  };
  for (const n of [...nodes]) if (!state.has(n.id)) dfs(n.id);
  // Rows from the arrows down alone, to see how far each arrow back up goes.
  const layering = (es: FEdge[]) => {
    for (let changed = true; changed; ) {
      changed = false;
      for (const e of es)
        if (nodes[e.to].layer < nodes[e.from].layer + 1) {
          nodes[e.to].layer = nodes[e.from].layer + 1;
          changed = true;
        }
    }
  };
  layering(edges.filter((e) => !back.has(e)));
  // An arrow with its exact reverse, and an arrow back up one row, are
  // flipped and placed with the others; an arrow back up several rows goes
  // round the right in a lane of its own (narrower, and clearer, than
  // threading it through the rows between); a loop goes on its box's side.
  const loops: FEdge[] = [];
  const flipped: FEdge[] = [];
  for (const e of back) {
    const reverse = edges.find((f) => !back.has(f) && f.from === e.to && f.to === e.from);
    if (e.from === e.to) loops.push(e);
    else if (reverse) [reverse.both, reverse.upLabel] = [true, e.label];
    else if (nodes[e.from].layer - nodes[e.to].layer <= 1) flipped.push({ from: e.to, to: e.from, label: e.label, up: true });
    else loops.push(e);
  }
  edges = edges.filter((e) => !back.has(e)).concat(flipped);

  // Longest-path layering.
  layering(edges);

  // Long edges get a chain of dummy nodes so every edge spans one layer.
  // A long edge's label goes on its first stretch, by the box it leaves:
  // its last stretch can share a line with other arrows into the same box,
  // and a label there reads as theirs.
  const final: FEdge[] = [];
  for (const e of edges) {
    const special = !!(e.up || e.both);
    const pieces: FEdge[] = [];
    let prev = e.from;
    let [label, upLabel] = [e.label, e.upLabel ?? ""];
    for (let l = nodes[e.from].layer + 1; l < nodes[e.to].layer; l++) {
      const d = node("", true);
      d.layer = l;
      pieces.push({ from: prev, to: d.id, label, upLabel, special, both: e.both });
      [label, upLabel] = ["", ""];
      prev = d.id;
    }
    pieces.push({ from: prev, to: e.to, label, upLabel, special, both: e.both });
    if (special) [pieces[0].headTop, pieces[pieces.length - 1].headBottom] = [true, !!e.both];
    final.push(...pieces);
  }

  // Arrows into a box land on its centre and may share the line there, but
  // only those from a box with nowhere else to go: a line from a box with
  // other arrows too would join theirs, and read as reaching those boxes.
  // Each of those gets an entry column of its own (entries(), below).
  // (A line through hidden routing points starts at the box before them.)
  const startOf = (id: number): number => (nodes[id].dummy ? startOf(final.find((e) => e.to === id)?.from ?? id) : id);
  const forks = (id: number) => final.filter((e) => e.from === startOf(id) && !e.special).length > 1;
  const entryCount = (n: FNode) => {
    const into = final.filter((e) => e.to === n.id && !e.special);
    const own = into.filter((e) => forks(e.from)).length;
    return own && into.length > 1 ? own + (into.length > own ? 1 : 0) : 1;
  };
  // A box with special lines is wide enough to hold them a column apart:
  // beside its centre line (the ordinary arrows'), two columns off on
  // alternate sides; without one, side by side two apart. (Two columns in
  // from each corner, as span() has it.)
  for (const n of nodes) {
    if (n.kind !== "box") continue;
    const need = (special: number, ordinary: boolean) => (!special ? 0 : ordinary ? 4 * Math.ceil(special / 2) + 1 + 4 : special > 1 ? 2 * special + 3 : 0);
    const out = final.filter((e) => e.from === n.id);
    const into = final.filter((e) => e.to === n.id);
    n.w = Math.max(n.w, need(out.filter((e) => e.special).length, out.some((e) => !e.special)), need(into.filter((e) => e.special).length, into.some((e) => !e.special)));
    // Room for an entry column each (two apart) when sources with other
    // boxes to go to point into it too (entries(), below).
    const ports = entryCount(n);
    if (ports > 1) n.w = Math.max(n.w, 2 * ports + 3);
  }
  const depth = Math.max(...nodes.map((n) => n.layer)) + 1;
  const layers: FNode[][] = Array.from({ length: depth }, () => []);
  for (const n of nodes) layers[n.layer].push(n);
  const preds = (n: FNode) => final.filter((e) => e.to === n.id).map((e) => nodes[e.from]);
  const succs = (n: FNode) => final.filter((e) => e.from === n.id).map((e) => nodes[e.to]);
  // The ordinary arrows down, which share lines (buses); the special ones
  // each have a line of their own.
  const downs = (n: FNode) => final.filter((e) => e.from === n.id && !e.special).map((e) => nodes[e.to]);
  /** A label's lines: wrapped at spaces to about 12 characters, since width
   *  is what makes a drawing hard to read. */
  const labelLines = (t: string): string[] => {
    if (strWidth(t) <= 12) return [t];
    const out: string[] = [];
    for (const word of t.split(" ")) {
      const last = out[out.length - 1];
      if (last !== undefined && strWidth(last) + 1 + strWidth(word) <= 12) out[out.length - 1] = `${last} ${word}`;
      else out.push(word);
    }
    return out;
  };
  const labelW = (t: string) => Math.max(0, ...labelLines(t).map(strWidth));
  /** The label blocks of a special piece: an arrow up's label, or a two-way
   *  line's two, marked with the way each goes (continued lines indented). */
  const specialBlocks = (e: FEdge): { lines: string[]; text: string; up: boolean }[] => {
    const marked = (mark: string, t: string) => labelLines(t).map((l, i) => (i ? "  " : `${mark} `) + l);
    if (!e.both) return e.label ? [{ lines: labelLines(e.label), text: e.label, up: !!e.up }] : [];
    return [
      ...(e.label ? [{ lines: marked("▼", e.label), text: e.label, up: false }] : []),
      ...(e.upLabel ? [{ lines: marked("▲", e.upLabel), text: e.upLabel, up: true }] : []),
    ];
  };
  const specialText = (e: FEdge): string[] => specialBlocks(e).flatMap((b) => b.lines);

  // Order within layers by barycentre to reduce crossings, then swap
  // neighbours while that removes crossings, keeping the best order seen.
  const indexIn = (n: FNode) => layers[n.layer].indexOf(n);
  const crossingsBelow = (l: number) => {
    const es = final.filter((e) => nodes[e.from].layer === l).map((e) => [indexIn(nodes[e.from]), indexIn(nodes[e.to])]);
    let k = 0;
    for (let i = 0; i < es.length; i++) for (let j = i + 1; j < es.length; j++) if ((es[i][0] - es[j][0]) * (es[i][1] - es[j][1]) < 0) k++;
    return k;
  };
  const crossings = () => [...Array(Math.max(0, depth - 1)).keys()].reduce((s, l) => s + crossingsBelow(l), 0);
  let best = { k: crossings(), order: layers.map((l) => [...l]) };
  const keep = () => {
    const k = crossings();
    if (k < best.k) best = { k, order: layers.map((l) => [...l]) };
  };
  for (let iter = 0; iter < 8; iter++) {
    const down = iter % 2 === 0;
    const range = down ? [...Array(depth).keys()].slice(1) : [...Array(depth).keys()].reverse().slice(1);
    for (const l of range) {
      const bary = new Map(
        layers[l].map((n, i) => {
          const ns = down ? preds(n) : succs(n);
          return [n, ns.length ? ns.reduce((s, m) => s + indexIn(m), 0) / ns.length : i] as const;
        }),
      );
      layers[l].sort((a, b) => bary.get(a)! - bary.get(b)!);
    }
    keep();
  }
  layers.splice(0, depth, ...best.order);
  const around = (l: number) => (l > 0 ? crossingsBelow(l - 1) : 0) + (l < depth - 1 ? crossingsBelow(l) : 0);
  for (let pass = 0, swapped = true; swapped && pass < 10; pass++) {
    swapped = false;
    for (let l = 0; l < depth; l++) {
      const layer = layers[l];
      for (let i = 0; i + 1 < layer.length; i++) {
        const before = around(l);
        [layer[i], layer[i + 1]] = [layer[i + 1], layer[i]];
        if (around(l) < before) swapped = true;
        else [layer[i], layer[i + 1]] = [layer[i + 1], layer[i]];
      }
    }
  }

  // State machines: an arrow back up joins both its boxes at the right side,
  // and a loop joins its box twice; each such join is a row of the box,
  // which grows to fit: arrows coming in first (from above), then the loop,
  // then arrows going out (downwards), so no two of them cross.
  const side = new Map<number, { ins: FEdge[]; outs: FEdge[]; self: FEdge | null }>();
  const sideOf = (id: number) => side.get(id) ?? side.set(id, { ins: [], outs: [], self: null }).get(id)!;
  for (const e of loops) {
    if (e.from === e.to) sideOf(e.from).self = e;
    else {
      sideOf(e.from).outs.push(e);
      sideOf(e.to).ins.push(e);
    }
  }
  // Each arrow back up has a lane at the right, the shortest innermost. An
  // arrow with an outer lane comes into its box higher, at the inner side
  // column, and goes out of its box lower, so the lines of two arrows at
  // one box never cross.
  const rise = (e: FEdge) => nodes[e.from].layer - nodes[e.to].layer;
  const laneRank = new Map(loops.filter((e) => e.from !== e.to).sort((a, b) => rise(a) - rise(b)).map((e, i) => [e, i]));
  for (const [id, s] of side) {
    s.ins.sort((a, b) => laneRank.get(b)! - laneRank.get(a)!);
    s.outs.sort((a, b) => laneRank.get(a)! - laneRank.get(b)!);
    nodes[id].h = Math.max(3, 2 + s.ins.length + (s.self ? 2 : 0) + s.outs.length);
  }

  // Horizontal placement: pull each node towards its neighbours' centres,
  // keeping layer order and a minimum gap.
  // Columns between boxes: two, since width counts most.
  const GAP = 2;
  const centre = (n: FNode) => n.x + Math.floor(n.w / 2);
  // Room for the labels on arrows into a box: the first label is drawn to
  // the right of its arrow (from centre + 2), the second to the left (ending
  // at centre - 2). A box's footprint includes them, plus one space.
  // Arrows from different boxes into one join on a line before its arrow
  // head, where a label would read as all of theirs: there, each label goes
  // on its own box's line, above the join (when the box has no other arrow
  // in that line).
  const onStem = (e: FEdge) => !e.special && !!e.label && final.filter((g) => g.to === e.to && !g.special).length > 1 && downs(nodes[e.from]).length === 1;
  const incoming = (n: FNode) => final.filter((e) => e.to === n.id && !e.special && e.label && !onStem(e));
  /** Which side of its line a special piece's labels go in a state machine:
   *  over the box it goes into. A line from a box further left joins this
   *  box near its left edge, so its labels go right; from further right,
   *  left. (From the boxes' places as they stand.) */
  const inwardOf = (e: FEdge): "left" | "right" => (centre(nodes[e.from]) > centre(nodes[e.to]) ? "left" : "right");
  /** How far a special line's labels can hang past the box's edge on their
   *  side: the line joins two columns in, so their width less the box's. */
  const overhang = (n: FNode, side: "left" | "right") =>
    Math.max(0, ...final.filter((e) => e.to === n.id && e.special && inwardOf(e) === side).map((e) => Math.max(0, ...specialText(e).map(strWidth)) + 3 - n.w + 1));
  const offL = (n: FNode) => {
    const second = incoming(n)[1];
    // Special lines' labels are on the box's inner side of the line, over
    // the box, so only what's wider than the box hangs past an edge.
    return Math.max(second ? Math.max(0, labelW(second.label) + 3 - Math.floor(n.w / 2)) : 0, overhang(n, "left"));
  };
  const labelRoomR = (n: FNode) => {
    const room = (w: number) => (w ? Math.max(0, 2 + w + 1 - (n.w - 1 - Math.floor(n.w / 2))) : 0);
    const first = incoming(n)[0];
    const stem = final.find((e) => e.from === n.id && onStem(e));
    return Math.max(room(first ? labelW(first.label) : 0), room(stem ? labelW(stem.label) : 0), overhang(n, "right"));
  };
  // A state's side lines start this many columns past its right edge: two,
  // or past the label on the arrow into its top, which their lines cross.
  const sideStart = (n: FNode) => {
    const first = side.get(n.id)?.ins.length ? incoming(n)[0] : undefined;
    return Math.max(2, first ? Math.floor(n.w / 2) + 2 + labelW(first.label) - (n.w - 1) + 2 : 0);
  };
  const sideRoomR = (n: FNode) => {
    const s = side.get(n.id);
    if (!s) return 0;
    // Arrows coming in from above start past the label over the box; arrows
    // out and a loop, two columns from it.
    let last = Math.max(s.ins.length ? sideStart(n) + s.ins.length - 1 : 0, 2 + Math.max(s.outs.length, 1) - 1);
    if (s.self?.label) last = Math.max(last, 3 + strWidth(s.self.label));
    return last + 1;
  };
  const offR = (n: FNode) => Math.max(labelRoomR(n), sideRoomR(n));
  /** How far right of box `n` its neighbour `m` must start. A box's labels
   *  are in the rows above it, so the next box only has to keep its own
   *  lines and labels clear of them: its border can slide in under them. */
  const lineInset = (m: FNode) => (m.kind !== "box" ? 0 : m.w >= 7 ? 2 : 1);
  const dist = (n: FNode, m: FNode) => n.w - 1 + Math.max(sideRoomR(n) + GAP + offL(m), labelRoomR(n) + 2 + Math.max(offL(m), -lineInset(m)));
  for (const layer of layers) layer.forEach((n, i) => (n.x = i ? layer[i - 1].x + dist(layer[i - 1], n) : offL(n)));
  const place = (layer: FNode[], neighbours: (n: FNode) => FNode[]) => {
    const want = layer.map((n) => {
      // (A box with nothing on this side lines up with what's on the other.)
      const ns = neighbours(n).length ? neighbours(n) : [...preds(n), ...succs(n)];
      return ns.length ? Math.round(ns.reduce((s, m) => s + centre(m), 0) / ns.length) - Math.floor(n.w / 2) : n.x;
    });
    // Packed from the left: each where it wants to be, or pushed right.
    const fromLeft: number[] = [];
    layer.forEach((n, i) => (fromLeft[i] = i ? Math.max(want[i], fromLeft[i - 1] + dist(layer[i - 1], n)) : want[i]));
    // Packing from the left alone leaves holes: pack from the right too, take
    // the middle, and pack from the left again so nothing overlaps.
    const fromRight: number[] = [];
    for (let i = layer.length - 1; i >= 0; i--) fromRight[i] = i < layer.length - 1 ? Math.min(want[i], fromRight[i + 1] - dist(layer[i], layer[i + 1])) : want[i];
    layer.forEach((n, i) => (n.x = i ? Math.max(Math.round((fromLeft[i] + fromRight[i]) / 2), layer[i - 1].x + dist(layer[i - 1], n)) : Math.round((fromLeft[i] + fromRight[i]) / 2)));
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let l = 1; l < depth; l++) place(layers[l], preds);
    for (let l = depth - 2; l >= 0; l--) place(layers[l], succs);
  }
  // Last, down once more: the upward pass moved the boxes above the last
  // rows after those were placed under them.
  for (let l = 1; l < depth; l++) place(layers[l], preds);
  // A line into a box one column from the line out of the box above it
  // reads as two lines side by side (┬┴): line the box up under it, pushing
  // its neighbours along a column when they're in the way. A routing point
  // (a long arrow passing) is moved a column further off instead, so lines
  // never merge.
  const shift = (layer: FNode[], i: number, by: number) => {
    layer[i].x += by;
    if (by > 0)
      for (let j = i + 1; j < layer.length; j++) {
        const min = layer[j - 1].x + dist(layer[j - 1], layer[j]);
        if (layer[j].x >= min) break;
        layer[j].x = min;
      }
    else
      for (let j = i - 1; j >= 0; j--) {
        const max = layer[j + 1].x - dist(layer[j], layer[j + 1]);
        if (layer[j].x <= max) break;
        layer[j].x = max;
      }
  };
  for (let l = 1; l < depth; l++) {
    const layer = layers[l];
    layer.forEach((n, i) => {
      const p = preds(n).find((q) => Math.abs(centre(q) - centre(n)) === 1);
      if (p) shift(layer, i, n.dummy ? centre(n) - centre(p) : centre(p) - centre(n));
    });
  }
  const minX = Math.min(...nodes.map((n) => n.x - offL(n)));
  for (const n of nodes) n.x -= minX;

  // Vertical placement and drawing. An arrow in a lane has a row of its own
  // below the layer it leaves and above the layer it reaches, unless it can
  // go straight along its box's row (nothing to its right).
  const cv = new Canvas();
  const unplaced: FEdge[] = [];
  const across = loops.filter((e) => e.from !== e.to);
  const clearRight = (n: FNode) => !layers[n.layer].some((m) => m.kind === "box" && m.x > n.x);
  const straightOut = new Set(across.filter((e) => clearRight(nodes[e.from])));
  const straightIn = new Set(across.filter((e) => clearRight(nodes[e.to])));
  const outCount = (l: number) => across.filter((e) => nodes[e.from].layer === l && !straightOut.has(e)).length;
  const inCount = (l: number) => across.filter((e) => nodes[e.to].layer === l && !straightIn.has(e)).length;
  const layerH: number[] = [];
  /** Each gap's row of ▲ heads (0 or 1), above the lanes' rows. */
  const headRows: number[] = [];
  const layerTop: number[] = [];
  const taken: [number, number, number][] = [];
  // Columns that already have a label, by row (one row of labels a gap).
  const labelled = new Set<string>();
  /** Labels to place once every line is drawn: lines from `row` down, beside
   *  the line at `cc`; `text` and `up` name it if it's lost. */
  const pendingLabels: { e: FEdge; cc: number; row: number; stem?: boolean; lines: string[]; text: string; up?: boolean; inward?: "left" | "right"; groupW?: number }[] = [];
  /** The side each special line's labels went, so all of them go the same way. */
  const sideOfLine = new Map<FEdge, number>();
  const lostText = new Map<FEdge, { text: string; up: boolean }[]>();
  /** The columns a line can join a box at: inside its corners, and two
   *  from them when the box is wide enough. */
  const span = (n: FNode): [number, number] => (n.kind !== "box" ? [n.x, n.x] : n.w >= 7 ? [n.x + 2, n.x + n.w - 3] : [n.x + 1, n.x + n.w - 2]);
  let top = inCount(0);
  for (let l = 0; l < depth; l++) {
    const H = Math.max(...layers[l].map((n) => n.h));
    layerTop[l] = top;
    layerH[l] = H;
    for (const n of layers[l]) {
      if (n.dummy) cv.vline(n.x, top, top + H - 1);
      else if (n.kind === "start") cv.put(top + H - 1, n.x, "●");
      else if (n.kind === "end") cv.put(top, n.x, "◉");
      else {
        cv.labelBox(top, n.x, n.label, n.w, n.h);
        const border = borderOf(marks.get(n.id) ?? null);
        if (border) cv.styleBox(top, n.x, n.w, n.h, border);
      }
    }
    if (l === depth - 1) break;

    // Each parent's arrows run along a bus row; rows are chosen so lines
    // cross as little as possible and never run along one another, and
    // parents whose lines only meet where they enter the same box share one.
    const parents = layers[l].filter((n) => downs(n).length);
    // Where each arrow enters its box: the centre, or, from a box with other
    // arrows, a column of its own, two apart either side of it, in the order
    // of the boxes they come from (so they don't cross on the way).
    const entry = new Map<string, number>();
    for (const c of layers[l + 1]) {
      const from = parents.filter((p) => downs(p).includes(c));
      const own = from.filter((p) => forks(p.id));
      if (c.kind !== "box" || from.length < 2 || !own.length) continue;
      const shared = from.length > own.length;
      const [lo, hi] = span(c);
      const cols: number[] = [];
      for (let d = 0; cols.length < own.length + (shared ? 1 : 0) && d <= hi - lo; d += 2) {
        for (const x of d ? [centre(c) - d, centre(c) + d] : [centre(c)]) if (x >= lo && x <= hi && cols.length < own.length + (shared ? 1 : 0)) cols.push(x);
      }
      // The shared ones (if any) keep the centre; the others, in the order
      // of the boxes they come from, the columns either side.
      const sides = cols.filter((x) => !shared || x !== centre(c)).sort((a, b) => a - b);
      [...own].sort((a, b) => centre(a) - centre(b)).forEach((p, i) => entry.set(`${p.id}:${c.id}`, sides[i] ?? centre(c)));
    }
    const into = (p: FNode, c: FNode) => entry.get(`${p.id}:${c.id}`) ?? centre(c);
    const rowOf = busRows(parents.map((p) => ({ x: centre(p), alone: !forks(p.id), to: downs(p).map((c) => ({ id: c.id, x: into(p, c) })) })));
    const spans = parents.map((p, i) => {
      const cs = [centre(p), ...downs(p).map((c) => into(p, c))];
      return { p, lo: Math.min(...cs), hi: Math.max(...cs), row: rowOf[i] };
    });
    const rowEnds = [...new Set(rowOf)];
    const gapEdges = final.filter((e) => nodes[e.from].layer === l);
    const labelRows = Math.max(0, ...gapEdges.filter((e) => !e.special && e.label && !onStem(e)).map((e) => labelLines(e.label).length));
    // Rows for labels on boxes' own lines, above where they join.
    const stemRows = Math.max(0, ...gapEdges.filter(onStem).map((e) => labelLines(e.label).length));

    // A state machine's lines up and two-way lines: each its own column,
    // where both boxes have room for it and clear of the other lines (a
    // column apart), straight down; where the boxes don't overlap, one jog,
    // on a row of its own.
    const avoid = [...parents.map(centre), ...gapEdges.filter((e) => !e.special).map((e) => into(nodes[e.from], nodes[e.to]))];
    // A column near `near`, a column clear of the other lines; failing that,
    // beside one. With `toward`, first on that side of every line in the
    // range, so a jog that way crosses none of them.
    // With `room`, first where its labels (that wide, to its right) are
    // clear of the other lines too.
    const pick = (lo: number, hi: number, near: number, toward?: number, room = 0) => {
      const cs = [...Array(Math.max(0, hi - lo + 1)).keys()].map((k) => lo + k).sort((a, b) => Math.abs(a - near) - Math.abs(b - near) || a - b);
      const inRange = avoid.filter((a) => a >= lo && a <= hi);
      const beyond = toward === undefined || !inRange.length ? cs : cs.filter((c) => (toward > c ? c > Math.max(...inRange) : c < Math.min(...inRange)));
      const clear = (c: number) => avoid.every((a) => Math.abs(a - c) > 1);
      const off = (c: number) => !avoid.includes(c);
      const roomy = (c: number) => !room || avoid.every((a) => a <= c || a > c + 2 + room);
      return beyond.find((c) => clear(c) && roomy(c)) ?? cs.find((c) => clear(c) && roomy(c)) ?? beyond.find(clear) ?? beyond.find(off) ?? cs.find(clear) ?? cs.find(off);
    };
    // Lines that can run straight down take their columns first; then each
    // that jogs ends where its labels fit beside it.
    const overlaps = (e: FEdge) => {
      const [[pl, ph], [cl, ch]] = [span(nodes[e.from]), span(nodes[e.to])];
      return Math.max(pl, cl) <= Math.min(ph, ch);
    };
    const routes = gapEdges
      .filter((e) => e.special)
      .sort((a, b) => Number(overlaps(b)) - Number(overlaps(a)))
      .map((e) => {
        const [P, C] = [nodes[e.from], nodes[e.to]];
        const [[pl, ph], [cl, ch]] = [span(P), span(C)];
        const [lo, hi] = [Math.max(pl, cl), Math.min(ph, ch)];
        const room = Math.max(0, ...specialText(e).map(strWidth));
        let x1 = lo <= hi ? pick(lo, hi, Math.round((lo + hi) / 2), undefined, room) : undefined;
        let x2 = x1;
        if (x1 === undefined) {
          x1 = pick(pl, ph, Math.min(ph, Math.max(pl, centre(C))), centre(C)) ?? Math.min(ph, Math.max(pl, centre(C)));
          x2 = pick(cl, ch, Math.min(ch, Math.max(cl, x1)), x1, room) ?? Math.min(ch, Math.max(cl, x1));
        }
        avoid.push(x1, x2!);
        return { e, P, C, x1, x2: x2!, jog: x1 !== x2 };
      });
    // Lines that jog the same way leave in the order of the boxes they go
    // to, so they don't cross each other on the way.
    for (const right of [true, false]) {
      const same = routes.filter((r) => r.jog && r.x2 > r.x1 === right);
      const xs = same.map((r) => r.x1).sort((a, b) => a - b);
      same.sort((a, b) => a.x2 - b.x2).forEach((r, i) => (r.x1 = xs[i]));
    }
    const headRow = routes.some((r) => r.e.headTop && r.P.kind === "box") ? 1 : 0;
    headRows[l] = headRow;
    // (At least one row between a two-way line's heads, so it has a shaft.)
    const textRows = Math.max(0, ...routes.map((r) => specialText(r.e).length), routes.some((r) => r.e.both && r.P.kind === "box" && r.C.kind === "box") ? 1 : 0);
    // Jogs that go right turn on rows from the top in order from the
    // rightmost; those that go left, from the leftmost; so none crosses
    // another.
    const jogs = [
      ...routes.filter((r) => r.x2 > r.x1).sort((a, b) => b.x1 - a.x1),
      ...routes.filter((r) => r.x2 < r.x1).sort((a, b) => a.x1 - b.x1),
    ];
    // Rows: heads, jogs, labels on boxes' own lines, the shared lines, then
    // the special lines' labels and the others' (where only lines into the
    // boxes below pass), and the arrowheads.
    const jogTop = top + H + headRow + outCount(l) + inCount(l + 1);
    const busTop = jogTop + jogs.length + stemRows;
    const textTop = busTop + rowEnds.length;
    const arrowRow = textTop + textRows + labelRows;
    const nextTop = arrowRow + 1;

    for (const s of spans) {
      const bus = busTop + s.row;
      cv.vline(centre(s.p), s.p.kind === "start" ? top + H - 1 : top + s.p.h - 1, bus);
      cv.hline(bus, s.lo, s.hi);
      for (const c of downs(s.p)) {
        const cc = into(s.p, c);
        if (c.dummy) cv.vline(cc, bus, nextTop);
        else {
          cv.vline(cc, bus, arrowRow);
          cv.put(arrowRow, cc, "▼");
        }
        const e = gapEdges.find((g) => g.from === s.p.id && g.to === c.id && !g.special);
        if (e && onStem(e)) pendingLabels.push({ e, cc: centre(s.p), row: busTop - labelLines(e.label).length, stem: true, lines: labelLines(e.label), text: e.label });
        else if (e?.label) pendingLabels.push({ e, cc, row: arrowRow - labelLines(e.label).length, lines: labelLines(e.label), text: e.label });
      }
    }
    // Where one box's line crosses another's, the crossing line is drawn
    // over it ("─│─"), not joined (┼): it doesn't go where the other goes.
    {
      const verticals = spans.flatMap((s) => {
        const bus = busTop + s.row;
        return [
          { s, x: centre(s.p), a: s.p.kind === "start" ? top + H - 1 : top + s.p.h - 1, b: bus },
          ...downs(s.p).map((c) => ({ s, x: into(s.p, c), a: bus, b: c.dummy ? nextTop : arrowRow })),
        ];
      });
      for (const s of spans) {
        const row = busTop + s.row;
        for (const v of verticals) if (v.s !== s && v.x > s.lo && v.x < s.hi && row > v.a && row < v.b) cv.put(row, v.x, "│");
      }
    }
    for (const { e, P, C, x1, x2, jog } of routes) {
      // A head touches the box's edge, as a downward arrow's does; a tail
      // joins it (┬, ┴).
      const headUp = e.headTop && P.kind === "box";
      const headDown = e.headBottom && C.kind === "box";
      const from = headUp ? top + P.h : P.kind === "box" ? top + P.h - 1 : top + H - 1;
      const to = headDown ? arrowRow : nextTop;
      if (jog) {
        const y = jogTop + jogs.findIndex((r) => r.e === e);
        cv.vline(x1, from, y);
        cv.hline(y, x1, x2);
        cv.vline(x2, y, to);
      } else cv.vline(x1, from, to);
      if (headUp) cv.put(top + P.h, x1, "▲");
      if (headDown) cv.put(arrowRow, x2, "▼");
      // Its labels beside it, once it has turned towards its own box.
      let row = textTop;
      for (const b of specialBlocks(e)) {
        pendingLabels.push({ e, cc: x2, row, stem: true, lines: b.lines, text: b.text, up: b.up, inward: C.kind === "box" && x2 >= centre(C) ? "left" : "right", groupW: Math.max(...specialText(e).map(strWidth)) });
        row += b.lines.length;
      }
    }
    top = nextTop;
  }

  // A state machine's arrows back up: out of the box's side, down to the
  // arrow's own row, right to its own lane, up to its row above the box it
  // goes to, and in at that box's side. A lane is just past what's drawn in
  // the layers the arrow spans and past the lanes it would overlap (the
  // shortest arrows go first, so they're innermost); its label is on its
  // row, in the first clear stretch after the box it leaves.
  if (loops.length) {
    const right = (n: FNode) => n.x + n.w - 1;
    const extent = layers.map((ns) => Math.max(0, ...ns.map((n) => (n.kind === "box" ? right(n) + offR(n) : n.x))));
    const s = (n: FNode) => side.get(n.id)!;
    const colIn = (e: FEdge) => right(nodes[e.to]) + sideStart(nodes[e.to]) + s(nodes[e.to]).ins.indexOf(e);
    const colOut = (e: FEdge) => {
      const f = s(nodes[e.from]);
      // Arrows out and loops run below the label above the box: only arrows
      // coming down past it start beyond it.
      return right(nodes[e.from]) + 2 + f.outs.length - 1 - f.outs.indexOf(e);
    };
    const rowIn = (e: FEdge) => layerTop[nodes[e.to].layer] + 1 + s(nodes[e.to]).ins.indexOf(e);
    const rowOut = (e: FEdge) => {
      const f = s(nodes[e.from]);
      return layerTop[nodes[e.from].layer] + 1 + f.ins.length + (f.self ? 2 : 0) + f.outs.indexOf(e);
    };
    // Rows in a gap: arrows leaving, rightmost box first, then arrows
    // arriving, leftmost box first, each box's in the order of its side
    // rows; so no arrow crosses another's side line.
    const outY = new Map<FEdge, number>();
    const inY = new Map<FEdge, number>();
    for (let l = 0; l < depth; l++) {
      const leaving = across.filter((e) => nodes[e.from].layer === l && !straightOut.has(e)).sort((a, b) => nodes[b.from].x - nodes[a.from].x || s(nodes[a.from]).outs.indexOf(a) - s(nodes[b.from]).outs.indexOf(b));
      leaving.forEach((e, i) => outY.set(e, layerTop[l] + layerH[l] + (headRows[l] ?? 0) + i));
      const arriving = across.filter((e) => nodes[e.to].layer === l && !straightIn.has(e)).sort((a, b) => nodes[a.to].x - nodes[b.to].x || s(nodes[a.to]).ins.indexOf(a) - s(nodes[b.to]).ins.indexOf(b));
      const first = l === 0 ? 0 : layerTop[l - 1] + layerH[l - 1] + headRows[l - 1] + outCount(l - 1);
      arriving.forEach((e, i) => inY.set(e, first + i));
    }
    // A box's arrow to itself, with its label, before the arrows back up:
    // their labels go in the first clear stretch beside the box, and must
    // find this one already there. (Drawn after them, it went over a label
    // that wrapped onto its row, with nothing to say words were lost.)
    for (const [id, f] of side) {
      if (!f.self) continue;
      const n = nodes[id];
      const a = layerTop[n.layer] + 1 + f.ins.length;
      const c = right(n) + 2;
      cv.hline(a, right(n), c);
      cv.vline(c, a, a + 1);
      cv.hline(a + 1, right(n), c);
      cv.put(a + 1, right(n) + 1, "◀");
      if (f.self.label) cv.put(a, c + 2, f.self.label);
    }
    const lanes: { top: number; bottom: number; x: number }[] = [];
    for (const e of [...across].sort((a, b) => laneRank.get(a)! - laneRank.get(b)!)) {
      const F = nodes[e.from];
      const T = nodes[e.to];
      const [rf, rt] = [rowOut(e), rowIn(e)];
      const [out, into] = [straightOut.has(e), straightIn.has(e)];
      // Where the arrow runs right to its lane, and back left from it.
      const [yo, yi] = [out ? rf : outY.get(e)!, into ? rt : inY.get(e)!];
      const [cf, ct] = [out ? right(F) : colOut(e), into ? right(T) : colIn(e)];
      let x = Math.max(...extent.slice(T.layer, F.layer + 1)) + 2;
      for (const l of lanes) if (l.top <= yo && l.bottom >= yi) x = Math.max(x, l.x + 2);
      // The label: " event " where its row is clear, with a line each side;
      // a long one wraps, its last line on the row and the others just above
      // it, starting where its words do.
      const clear = (row: number, from: number, w: number) => ![...Array(w + 2).keys()].some((k) => cv.has(row, from - 1 + k));
      let lines = e.label ? labelLines(e.label) : [];
      let text = lines.length ? ` ${lines[lines.length - 1]} ` : "";
      let at = cf + 2;
      // Two clear columns before a line above the row, so it doesn't read
      // on from another label there (a loop's).
      const above = () => lines.slice(0, -1).every((l, k) => clear(yo - (lines.length - 1) + k, at, strWidth(l) + 1));
      while (text && !(clear(yo, at, strWidth(text)) && above()) && at < cf + 2 + 200) at++;
      if (lines.length > 1 && !(clear(yo, at, strWidth(text)) && above())) {
        // No room above: the whole label on the row, as one line.
        [lines, text, at] = [[e.label], ` ${e.label} `, cf + 2];
        while (!clear(yo, at, strWidth(text))) at++;
      }
      if (text) x = Math.max(x, at + strWidth(text) + 1, ...lines.slice(0, -1).map((l) => at + 1 + strWidth(l) + 1));
      lanes.push({ top: yi, bottom: yo, x });
      if (!out) {
        cv.hline(rf, right(F), cf);
        cv.vline(cf, rf, yo);
      }
      cv.hline(yo, cf, x);
      cv.vline(x, yi, yo);
      cv.hline(yi, ct, x);
      if (!into) {
        cv.vline(ct, yi, rt);
        cv.hline(rt, right(T), ct);
      }
      cv.put(rt, right(T) + 1, "◀");
      if (text) {
        cv.put(yo, at, text);
        lines.slice(0, -1).forEach((l, k) => cv.put(yo - (lines.length - 1) + k, at + 1, l));
      }
    }
  }

  // Labels last, once every line is drawn: the first label into a box goes
  // right of its arrow, the second left; each only where it covers no line
  // and doesn't touch another label.
  {
    const free = (row: number, a: number, b: number) =>
      a >= 0 && ![...Array(b - a + 1).keys()].some((k) => cv.has(row, a + k)) && !taken.some(([r, x, y]) => r === row && a <= y + 1 && b >= x - 1);
    // The drawing's right edge before any label: a label that would stick
    // out past it goes on the left when there's room.
    const edge = cv.width - 1;
    for (const { e, cc, row, stem, lines: ls, text, up = false, inward, groupW } of pendingLabels) {
      // (A special line's labels share one left edge, so ▼ and ▲ line up.)
      const w = groupW ?? Math.max(...ls.map(strWidth));
      // The same sides the layout made room for: the first labelled arrow
      // into a box on the right, the second on the left; on a box's own
      // line, the right; on a special line, over its box.
      // (With a space each side, so it never touches a line.)
      const fits = (c: number) => ls.every((l, k) => c >= 0 && free(row + k, Math.max(0, c - 1), c + strWidth(l)));
      // Past the right edge, left instead, if that keeps it well clear of
      // other labels (side by side, two would read as one).
      const apart = (c: number) => ls.every((l, k) => !taken.some(([r, x, y]) => r === row + k && c <= y + 4 && c + strWidth(l) - 1 >= x - 4));
      const edgeLeft = cc + 1 + w > edge && fits(cc - 1 - w) && apart(cc - 1 - w);
      const second = inward === "left" || (!stem && (incoming(nodes[e.to]).indexOf(e) === 1 || labelled.has(`${row}:${cc}`))) || edgeLeft;
      // A special line's labels all go the side its first went.
      const chosen = sideOfLine.get(e);
      const sides = chosen !== undefined ? [chosen ? cc - 1 - w : cc + 2] : second ? [cc - 1 - w, cc + 2] : [cc + 2, cc - 1 - w];
      const col = sides.find(fits) ?? (chosen !== undefined ? [cc - 1 - w, cc + 2].find(fits) : undefined);
      if (e.special && col !== undefined && chosen === undefined) sideOfLine.set(e, col < cc ? 1 : 0);
      if (col === undefined) {
        if (!unplaced.includes(e)) unplaced.push(e);
        lostText.set(e, [...(lostText.get(e) ?? []), { text, up }]);
        continue;
      }
      ls.forEach((l, k) => {
        cv.put(row + k, col, l);
        taken.push([row + k, col, col + strWidth(l) - 1]);
      });
      labelled.add(`${row}:${cc}`);
    }
  }

  // A start (●) under rows left for nothing: those rows go.
  let art = cv.render().replace(/^(\n)+/, "");
  const key = markKey([...marks.values()]);
  if (key) art += `\n\n${key}`;
  // An arrow spanning layers runs through hidden routing points: name the
  // box it starts from.
  const origin = (n: FNode): FNode => (n.dummy ? origin(preds(n)[0] ?? n) : n);
  // A two-way line's labels are named each with the way it goes.
  const lost = unplaced.flatMap((e) =>
    (lostText.get(e) ?? [{ text: e.label, up: false }]).map(({ text, up }) => {
      const [a, b] = [origin(nodes[e.from]).label, nodes[e.to].label];
      return `${text}” (${up ? `${b} → ${a}` : `${a} → ${b}`}`;
    }),
  );
  return { art, lost };
}

/** `alone`: the box has no other arrow (its line may share another's into
 *  the same box); by default, when it has one arrow. */
interface Bus { x: number; alone?: boolean; to: { id: number; x: number }[] }

/** The bus row for each parent in one gap between layers (0 = the top row).
 *  Tries the parents' orders (all of them when there are few) and packs each
 *  order into rows, keeping the one with the fewest lines run along one
 *  another, then the fewest crossings, then the fewest rows. */
export function busRows(buses: Bus[]): number[] {
  type V = { bus: number; x: number; from: number; to: number; tags: number[] };
  type H = { bus: number; row: number; a: number; b: number; tag: number };
  const segs = (rows: number[]) => {
    const vs: V[] = [], hs: H[] = [];
    buses.forEach((b, i) => {
      vs.push({ bus: i, x: b.x, from: -1, to: rows[i], tags: b.to.map((t) => t.id) });
      for (const t of b.to) {
        vs.push({ bus: i, x: t.x, from: rows[i], to: Infinity, tags: [t.id] });
        if (t.x !== b.x) hs.push({ bus: i, row: rows[i], a: Math.min(b.x, t.x), b: Math.max(b.x, t.x), tag: t.id });
      }
    });
    return { vs, hs };
  };
  const alone = (i: number) => buses[i].alone ?? buses[i].to.length === 1;
  // Two lines into the same box may share, only from boxes with nowhere else to go.
  const sameOf = (i: number, j: number, a: number[], b: number[]) => alone(i) && alone(j) && a.length === 1 && b.length === 1 && a[0] === b[0];
  // Horizontal lines in one row may only meet when both go into the same box.
  const fits = (hs: H[], h: H) => hs.every((o) => o.bus === h.bus || o.row !== h.row || h.a > o.b + 1 || o.a > h.b + 1 || (o.tag === h.tag && alone(o.bus) && alone(h.bus)));
  const cost = (rows: number[]) => {
    const { vs, hs } = segs(rows);
    let overlaps = 0, crossings = 0;
    for (let i = 0; i < vs.length; i++)
      for (let j = i + 1; j < vs.length; j++) {
        const [v, w] = [vs[i], vs[j]];
        if (v.bus !== w.bus && v.x === w.x && v.from <= w.to && w.from <= v.to && !sameOf(v.bus, w.bus, v.tags, w.tags)) overlaps++;
      }
    for (const v of vs)
      for (const h of hs) {
        if (v.bus === h.bus || v.x < h.a || v.x > h.b || h.row < v.from || h.row > v.to) continue;
        const end = v.x === h.a || v.x === h.b;
        const touching = h.row === v.from || h.row === v.to;
        if (sameOf(v.bus, h.bus, v.tags, [h.tag]) && (end || touching)) continue; // joins the line into the same box
        // A line ending on another's (either way) is drawn as a join: it
        // would read as going where the other goes.
        if (touching || end) overlaps++;
        else crossings++;
      }
    return overlaps * 1000 + crossings * 10 + Math.max(-1, ...rows) + 1;
  };
  const pack = (order: number[]) => {
    const rows = new Array<number>(buses.length).fill(0);
    let row = 0, placed: H[] = [];
    order.forEach((i, k) => {
      const trial = segs(rows.map((r, j) => (j === i ? row : r))).hs.filter((h) => h.bus === i);
      if (k > 0 && !trial.every((h) => fits(placed, h))) {
        row++;
        placed = [];
      }
      rows[i] = row;
      placed.push(...segs(rows).hs.filter((h) => h.bus === i));
    });
    return rows;
  };
  const byLeft = [...buses.keys()].sort((a, b) => Math.min(buses[a].x, ...buses[a].to.map((t) => t.x)) - Math.min(buses[b].x, ...buses[b].to.map((t) => t.x)));
  let best = pack(byLeft), bestCost = cost(best);
  if (buses.length > 1 && buses.length <= 6) {
    const permute = (rest: number[], done: number[]) => {
      if (!rest.length) {
        const rows = pack(done), c = cost(rows);
        if (c < bestCost) [best, bestCost] = [rows, c];
        return;
      }
      rest.forEach((x, i) => permute([...rest.slice(0, i), ...rest.slice(i + 1)], [...done, x]));
    };
    permute(byLeft, []);
  }
  return best;
}

// ----------------------------------------------------------------- sequence

interface Msg { from: number; to: number; text: string; dashed: boolean }

export function sequence(src: string): string {
  const actors: string[] = [];
  const actor = (name: string) => {
    let i = actors.indexOf(name);
    if (i < 0) i = actors.push(name) - 1;
    return i;
  };
  const msgs: Msg[] = [];
  for (const line of lines(src)) {
    const m = /^(.+?)\s*(\.\.>|->)\s*(.+)$/.exec(line.trim());
    if (!m) {
      actor(line.trim().replace(/^participant\s+/i, ""));
      continue;
    }
    const [to, text] = splitLabel(m[3]);
    msgs.push({ from: actor(m[1].trim()), to: actor(to), text, dashed: m[2] === "..>" });
  }
  if (actors.length === 0) return "";

  // Column centres: wide enough for the boxes and every label between them.
  const boxW = actors.map((a) => strWidth(a) + 4);
  const gap = actors.map((_, i) => (i + 1 < actors.length ? Math.ceil((boxW[i] + boxW[i + 1]) / 2) + 2 : 0));
  const need = (lo: number, hi: number, width: number) => {
    let have = 0;
    for (let i = lo; i < hi; i++) have += gap[i];
    if (have < width) gap[hi - 1] += width - have;
  };
  let selfRight = 0;
  for (const m of msgs) {
    const w = strWidth(m.text);
    if (m.from === m.to) {
      if (m.from + 1 < actors.length) need(m.from, m.from + 1, w + 7 + Math.ceil(boxW[m.from + 1] / 2));
      else selfRight = Math.max(selfRight, w + 6);
    } else {
      // The label goes in the first gap the arrow crosses, beside where it
      // leaves: past that it could sit on another participant's lifeline.
      const first = m.to > m.from ? m.from : m.from - 1;
      need(first, first + 1, w + 4);
    }
  }
  const centres: number[] = [];
  let x = Math.floor(boxW[0] / 2);
  for (let i = 0; i < actors.length; i++) {
    centres.push(x);
    x += gap[i];
  }

  const cv = new Canvas();
  const heads = (row: number) =>
    actors.forEach((a, i) => cv.labelBox(row, centres[i] - Math.floor(boxW[i] / 2), a, boxW[i]));
  heads(0);
  let row = 3;
  const body: (() => void)[] = [];
  for (const m of msgs) {
    const r = row;
    if (m.from === m.to) {
      const c = centres[m.from];
      body.push(() => {
        cv.hline(r, c, c + 3);
        cv.vline(c + 3, r, r + 1);
        cv.hline(r + 1, c, c + 3);
        if (m.dashed) {
          cv.put(r, c + 1, "╌╌");
          cv.put(r + 1, c + 2, "╌");
        }
        cv.put(r + 1, c + 1, "◀");
        cv.put(r, c + 5, m.text);
      });
      row += 3;
      continue;
    }
    const a = centres[m.from];
    const b = centres[m.to];
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    // The label's gap: from the lifeline the arrow leaves to the next one.
    const [glo, ghi] = b > a ? [a, centres[m.from + 1]] : [centres[m.from - 1], a];
    body.push(() => {
      if (m.text) cv.put(r, glo + Math.max(2, Math.floor((ghi - glo - strWidth(m.text)) / 2) + 1), m.text);
      cv.hline(r + 1, a, b);
      if (m.dashed) for (let c = lo + 1; c < hi; c++) if (!centres.includes(c)) cv.put(r + 1, c, "╌");
      cv.put(r + 1, b > a ? b - 1 : b + 1, b > a ? "▶" : "◀");
    });
    row += 3;
  }
  // Lifelines first, so message lines merge into them as junctions.
  for (const c of centres) cv.vline(c, 2, row);
  heads(row);
  body.forEach((f) => f());
  return cv.render();
}

// --------------------------------------------------------------------- tree

/** A line indented to no level used above it: the tree guesses its depth. */
function treeWarnings(src: string): string[] {
  const out: string[] = [];
  const stack: number[] = [];
  lines(src).forEach((l, i) => {
    const indent = /^\s*/.exec(l.replace(/\t/g, "    "))![0].length;
    let popped = -1;
    while (stack.length && stack[stack.length - 1] >= indent) popped = stack.pop()!;
    if (popped > indent && stack.length && stack[stack.length - 1] < indent)
      out.push(`Line ${i + 1} (“${l.trim()}”) is indented ${indent} space${indent === 1 ? "" : "s"}, between the ${stack[stack.length - 1]} and ${popped} of the lines above, so its place in the tree is a guess. Indent children by the same amount throughout (a tab counts as four spaces).`);
    stack.push(indent);
  });
  return out;
}

export function tree(src: string): string {
  const items = lines(src).map((l) => {
    const indent = (/^\s*/.exec(l.replace(/\t/g, "    "))?.[0].length ?? 0);
    return { indent, text: l.trim().replace(/^[-*+]\s+/, "") };
  });
  // Normalise to depths 0, 1, 2... from whatever indent widths were used.
  const depth: number[] = [];
  const stack: number[] = [];
  for (const it of items) {
    while (stack.length && stack[stack.length - 1] >= it.indent) stack.pop();
    depth.push(stack.length);
    stack.push(it.indent);
  }
  const isLast = (i: number) => {
    for (let j = i + 1; j < items.length; j++) {
      if (depth[j] < depth[i]) return true;
      if (depth[j] === depth[i]) return false;
    }
    return true;
  };
  const out: string[] = [];
  const open: boolean[] = [];
  items.forEach((it, i) => {
    const d = depth[i];
    if (d === 0) {
      out.push(it.text);
      return;
    }
    let prefix = "";
    for (let k = 1; k < d; k++) prefix += open[k] ? "│   " : "    ";
    const last = isLast(i);
    out.push(`${prefix}${last ? "└── " : "├── "}${it.text}`);
    open[d] = !last;
  });
  return out.join("\n");
}

// ------------------------------------------------------------------- layers

export function layers(src: string): string {
  const rows = lines(src).map((l) => l.split("|").map((s) => s.trim()).filter(Boolean));
  if (rows.length === 0) return "";
  const W = Math.max(...rows.map((r) => r.reduce((s, t) => s + strWidth(t) + 4, 0) + (r.length - 1)), 20);
  const cv = new Canvas();
  let top = 0;
  let prevCentres: number[] = [];
  for (const row of rows) {
    // Share the width out equally when every label fits with a space each
    // side, any remainder to the leftmost boxes; otherwise each box is its
    // label's width, and what's left is shared out the same way.
    const free = W - (row.length - 1);
    const need = row.map((t) => strWidth(t) + 4);
    const equal = Math.floor(free / row.length);
    const fits = need.every((n) => n <= equal);
    const spare = fits ? free - equal * row.length : free - need.reduce((s, n) => s + n, 0);
    const extra = (i: number) => Math.floor(spare / row.length) + (i < spare % row.length ? 1 : 0);
    let x = 0;
    const centres: number[] = [];
    const boxes: [number, number][] = [];
    row.forEach((t, i) => {
      const w = fits ? equal + (i < spare ? 1 : 0) : need[i] + extra(i);
      cv.labelBox(top, x, t, w);
      centres.push(x + Math.floor(w / 2));
      boxes.push([x, w]);
      x += w + 1;
    });
    if (prevCentres.length) {
      if (prevCentres.length === 1 || centres.length === 1) {
        // One box above or below a row of several: a line joins all of
        // them, from the middle of the one box.
        const one = Math.floor(W / 2);
        const many = prevCentres.length === 1 ? centres : prevCentres;
        const [lo, hi] = [Math.min(one, ...many), Math.max(one, ...many)];
        if (prevCentres.length === 1 && centres.length === 1) {
          cv.vline(one, top - 3, top - 1);
          cv.put(top - 1, one, "▼");
        } else {
          for (const c of prevCentres.length === 1 ? [one] : prevCentres) cv.vline(c, top - 3, top - 2);
          cv.hline(top - 2, lo, hi);
          for (const c of centres.length === 1 ? [one] : centres) {
            cv.vline(c, top - 2, top - 1);
            cv.put(top - 1, c, "▼");
          }
        }
      } else if (prevCentres.length === centres.length && prevCentres.every((c, i) => c > boxes[i][0] && c < boxes[i][0] + boxes[i][1] - 1)) {
        // As many above as below, each over its own: straight down.
        for (const c of prevCentres) {
          cv.vline(c, top - 3, top - 1);
          cv.put(top - 1, c, "▼");
        }
      } else {
        // Rows split differently: every box above into one line, and from
        // it to every box below, as with a single box.
        const all = [...prevCentres, ...centres];
        for (const c of prevCentres) cv.vline(c, top - 3, top - 2);
        cv.hline(top - 2, Math.min(...all), Math.max(...all));
        for (const c of centres) {
          cv.vline(c, top - 2, top - 1);
          cv.put(top - 1, c, "▼");
        }
      }
    }
    prevCentres = centres;
    top += 5;
  }
  return cv.render();
}

// ----------------------------------------------------------------- timeline

export function timeline(src: string): string {
  const events = lines(src).map((l) => splitLabel(l.trim()));
  if (events.length === 0) return "";
  const dw = Math.max(...events.map(([when]) => strWidth(when)));
  const pad = (s: string) => s + " ".repeat(dw - strWidth(s));
  const out: string[] = [];
  events.forEach(([when, what], i) => {
    if (i) out.push(`${" ".repeat(dw)}  │`);
    out.push(`${pad(when)}  ${i === events.length - 1 ? "◆" : "●"}  ${what}`.trimEnd());
  });
  return out.join("\n");
}

// ---------------------------------------------------------- events across

/** Words in lines of at most `max` characters (a longer word on its own). */
function wrapWords(s: string, max: number): string[] {
  const out: string[] = [];
  for (const word of s.split(" ").filter(Boolean)) {
    const last = out.length ? out[out.length - 1] : null;
    if (last !== null && strWidth(last) + 1 + strWidth(word) <= max) out[out.length - 1] = `${last} ${word}`;
    else out.push(word);
  }
  return out;
}

export const EVENT_WRAP = 12;

/** "now: 2.4": past the 2nd event, 0.4 of the way to the 3rd. */
const NOW = /^now\s*:\s*(-?\d+(?:\.\d+)?)\s*$/i;

/** An event timeline's source: its events, and where "now" is (1 is the
 *  first event, n the last), if it says. */
export function parseEvents(src: string): { events: [string, string][]; now: number | null; nowLines: string[] } {
  const all = lines(src).map((l) => l.trim());
  const nowLines = all.filter((l) => NOW.test(l));
  const now = nowLines.length ? Number(NOW.exec(nowLines[nowLines.length - 1])![1]) : null;
  return { events: all.filter((l) => !NOW.test(l)).map(splitLabel), now, nowLines };
}

/** A timeline left to right: each event's when above a line, a marker on
 *  it (◆ for the last), and its what under it, each centred on its marker.
 *  With "now", the line is solid up to it and dotted after, and events not
 *  reached yet are hollow. */
export function eventsAcross(src: string): string {
  const one = (s: string) => s.replace(/\s+/g, " ").trim();
  const parsed = parseEvents(src);
  const events = parsed.events.map(([when, what]) => ({ when: one(when), what: wrapWords(one(what), EVENT_WRAP) }));
  if (!events.length) return "";
  const GAP = 3;
  const cols = events.map((e) => Math.max(5, strWidth(e.when), ...e.what.map(strWidth)));
  const starts: number[] = [];
  cols.reduce((x, w) => (starts.push(x), x + w + GAP), 0);
  const centres = cols.map((w, i) => starts[i] + Math.floor((w - 1) / 2));
  const rows = Math.max(0, ...events.map((e) => e.what.length));
  const text = (get: (i: number) => string) => {
    let line = "";
    events.forEach((_, i) => {
      const t = get(i);
      if (!t) return;
      const at = centres[i] - Math.floor((strWidth(t) - 1) / 2);
      line += " ".repeat(Math.max(0, at - strWidth(line))) + t;
    });
    return line;
  };
  const last = events.length - 1;
  // Where now is: on the line, a column; past which event.
  let nowAt: number | null = null;
  let reached = last;
  if (parsed.now !== null) {
    const p = Math.min(last, Math.max(0, parsed.now - 1));
    reached = Math.floor(p);
    // The fraction as it was written: 2.3 - 2 is 0.2999…, which landed a
    // column short of where reading the drawing back works 0.3 out to be,
    // so some drawings couldn't be read back.
    const frac = Number((p - reached).toFixed(6));
    nowAt = centres[reached];
    if (frac > 0 && reached < last) {
      const d = centres[reached + 1] - centres[reached];
      // Started shows a cell; only all the way reaches the next event.
      nowAt += Math.min(d - 1, Math.max(1, Math.round(frac * d)));
    }
  }
  let axis = "";
  centres.forEach((c, i) => {
    if (i) for (let x = strWidth(axis); x < c; x++) axis += nowAt !== null && x > nowAt ? "┈" : "─";
    else axis += " ".repeat(c);
    axis += i <= reached ? (i === last ? "◆" : "●") : i === last ? "◇" : "○";
  });
  const out = [text((i) => events[i].when), axis, ...Array.from({ length: rows }, (_, r) => text((i) => events[i].what[r] ?? ""))];
  return out.join("\n");
}

function eventsNowWarnings(src: string): string[] {
  const { events, now, nowLines } = parseEvents(src);
  const out: string[] = [];
  const bad = lines(src).map((l) => l.trim()).filter((l) => /^now\s*:/i.test(l) && !NOW.test(l));
  for (const l of bad) out.push(`“${l}” isn't a place on the timeline, so it is drawn as an event: write “now: 2.4” for 40% of the way from the 2nd event to the 3rd.`);
  if (nowLines.length > 1) out.push(`There are ${nowLines.length} “now” lines; the last, now: ${now}, is drawn.`);
  if (now !== null && events.length && (now < 1 || now > events.length))
    out.push(`now: ${now} is off the timeline, which runs from 1 (the first event) to ${events.length} (the last), so it is drawn at the ${now < 1 ? "first" : "last"}.`);
  return out;
}
