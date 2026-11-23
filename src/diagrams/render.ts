// Text-to-diagram renderers. Each takes a small, forgiving source language and
// returns box-drawing art that lines up in any monospace font.

import { Canvas, strWidth } from "./canvas";
import { barChart, barWarnings, lineChart, lineWarnings } from "./charts";

export type DiagramKind = "flow" | "sequence" | "tree" | "layers" | "timeline" | "bar" | "line";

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
    help: "One arrow per line: A -> B. Chain them: A -> B -> C. Label the last arrow with  : text",
    example: "Request -> Cache hit?\nCache hit? -> Return cached: yes\nCache hit? -> Query DB: no\nQuery DB -> Store in cache -> Return cached",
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
    help: "One layer per line, top to bottom. Split a layer into side-by-side boxes with  |",
    example: "Browser\nAPI gateway\nAuth | Masking | Reports\nPostgres",
  },
  {
    kind: "timeline",
    name: "Timeline",
    help: "when: what — one event per line.",
    example: "2026-09: Spike started\n2026-10: Prototype demo\n2026-11: Decision\n2027-01: GA",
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
    help: "x: the x values, comma-separated. Then one series per line — Name: y1, y2, … (one y per x).",
    example: "x: 1, 2, 4, 8, 16\nMeasured: 1, 1.9, 3.4, 5.8, 8.1\nIdeal: 1, 2, 4, 8, 16",
  },
];

const lines = (src: string) =>
  src
    .split("\n")
    .map((l) => l.replace(/\s+$/, ""))
    .filter((l) => l.trim() && !l.trim().startsWith("#"));

/** Split "X: label" on the first ": " (a colon followed by a space). */
function splitLabel(s: string): [string, string] {
  const i = s.search(/:\s/);
  return i < 0 ? [s.trim(), ""] : [s.slice(0, i).trim(), s.slice(i + 1).trim()];
}

export function render(kind: DiagramKind, src: string): string {
  switch (kind) {
    case "flow": return flowchart(src);
    case "sequence": return sequence(src);
    case "tree": return tree(src);
    case "layers": return layers(src);
    case "timeline": return timeline(src);
    case "bar": return barChart(src);
    case "line": return lineChart(src);
  }
}

// ---------------------------------------------------------------- flowchart

interface FNode { id: number; label: string; dummy: boolean; layer: number; w: number; x: number }
interface FEdge { from: number; to: number; label: string }

export function flowchart(src: string): string {
  return flowchartReport(src).art;
}

/** Problems a reader of the source would want to know about: arrow labels
 *  the layout had no room to show. */
export function diagramWarnings(kind: DiagramKind, src: string): string[] {
  if (kind === "bar") return barWarnings(src);
  if (kind === "line") return lineWarnings(src);
  if (kind !== "flow") return [];
  return flowchartReport(src).lost.map((l) => `The label “${l}) couldn't be shown: a box has room for labels on two incoming arrows. Drop or shorten a label, or give that arrow its own box. (Arrows between the same two boxes are combined into one, with all their labels.)`);
}

function flowchartReport(src: string): { art: string; lost: string[] } {
  const nodes: FNode[] = [];
  const byLabel = new Map<string, FNode>();
  const node = (label: string, dummy = false) => {
    const existing = !dummy && byLabel.get(label);
    if (existing) return existing;
    const n: FNode = { id: nodes.length, label, dummy, layer: 0, w: dummy ? 1 : strWidth(label) + 4, x: 0 };
    nodes.push(n);
    if (!dummy) byLabel.set(label, n);
    return n;
  };

  let edges: FEdge[] = [];
  for (const line of lines(src)) {
    const parts = line.split(/\s*->\s*/);
    let label = "";
    if (parts.length > 1) [parts[parts.length - 1], label] = splitLabel(parts[parts.length - 1]);
    const ns = parts.filter(Boolean).map((p) => node(p.trim()));
    for (let i = 0; i + 1 < ns.length; i++) {
      edges.push({ from: ns[i].id, to: ns[i + 1].id, label: i + 2 === ns.length ? label : "" });
    }
  }
  if (nodes.length === 0) return { art: "", lost: [] };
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

  // Break cycles: DFS in order of appearance; back edges are listed as notes.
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
  const notes = [...back];
  edges = edges.filter((e) => !back.has(e));

  // Longest-path layering.
  let changed = true;
  while (changed) {
    changed = false;
    for (const e of edges) {
      if (nodes[e.to].layer < nodes[e.from].layer + 1) {
        nodes[e.to].layer = nodes[e.from].layer + 1;
        changed = true;
      }
    }
  }

  // Long edges get a chain of dummy nodes so every edge spans one layer.
  const final: FEdge[] = [];
  for (const e of edges) {
    let prev = e.from;
    for (let l = nodes[e.from].layer + 1; l < nodes[e.to].layer; l++) {
      const d = node("", true);
      d.layer = l;
      final.push({ from: prev, to: d.id, label: "" });
      prev = d.id;
    }
    final.push({ from: prev, to: e.to, label: e.label });
  }

  const depth = Math.max(...nodes.map((n) => n.layer)) + 1;
  const layers: FNode[][] = Array.from({ length: depth }, () => []);
  for (const n of nodes) layers[n.layer].push(n);
  const preds = (n: FNode) => final.filter((e) => e.to === n.id).map((e) => nodes[e.from]);
  const succs = (n: FNode) => final.filter((e) => e.from === n.id).map((e) => nodes[e.to]);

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

  // Horizontal placement: pull each node towards its neighbours' centres,
  // keeping layer order and a minimum gap.
  const GAP = 3;
  const centre = (n: FNode) => n.x + Math.floor(n.w / 2);
  // Room for the labels on arrows into a box: the first label is drawn to
  // the right of its arrow (from centre + 2), the second to the left (ending
  // at centre - 2). A box's footprint includes them, plus one space.
  const incoming = (n: FNode) => final.filter((e) => e.to === n.id && e.label);
  const offL = (n: FNode) => {
    const second = incoming(n)[1];
    return second ? Math.max(0, strWidth(second.label) + 3 - Math.floor(n.w / 2)) : 0;
  };
  const offR = (n: FNode) => {
    const first = incoming(n)[0];
    return first ? Math.max(0, 2 + strWidth(first.label) + 1 - (n.w - 1 - Math.floor(n.w / 2))) : 0;
  };
  for (const layer of layers) {
    let x = 0;
    for (const n of layer) {
      n.x = x + offL(n);
      x = n.x + n.w + offR(n) + GAP;
    }
  }
  const place = (layer: FNode[], neighbours: (n: FNode) => FNode[]) => {
    let right = -Infinity;
    for (const n of layer) {
      const ns = neighbours(n);
      const want = ns.length ? Math.round(ns.reduce((s, m) => s + centre(m), 0) / ns.length) - Math.floor(n.w / 2) : n.x;
      n.x = Math.max(want, right + GAP + offL(n));
      right = n.x + n.w - 1 + offR(n);
    }
  };
  for (let pass = 0; pass < 3; pass++) {
    for (let l = 1; l < depth; l++) place(layers[l], preds);
    for (let l = depth - 2; l >= 0; l--) place(layers[l], succs);
  }
  const minX = Math.min(...nodes.map((n) => n.x - offL(n)));
  for (const n of nodes) n.x -= minX;

  // Vertical placement and drawing.
  const cv = new Canvas();
  const unplaced: FEdge[] = [];
  let top = 0;
  for (let l = 0; l < depth; l++) {
    for (const n of layers[l]) {
      if (n.dummy) cv.vline(n.x, top, top + 2);
      else cv.labelBox(top, n.x, n.label, n.w);
    }
    if (l === depth - 1) break;

    // Each parent's arrows run along a bus row; rows are chosen so lines
    // cross as little as possible and never run along one another, and
    // parents whose lines only meet where they enter the same box share one.
    const parents = layers[l].filter((n) => succs(n).length);
    const rowOf = busRows(parents.map((p) => ({ x: centre(p), to: succs(p).map((c) => ({ id: c.id, x: centre(c) })) })));
    const spans = parents.map((p, i) => {
      const cs = [centre(p), ...succs(p).map(centre)];
      return { p, lo: Math.min(...cs), hi: Math.max(...cs), row: rowOf[i] };
    });
    const rowEnds = [...new Set(rowOf)];
    const gapEdges = final.filter((e) => nodes[e.from].layer === l);
    const hasLabel = gapEdges.some((e) => e.label);
    const busTop = top + 3;
    const arrowRow = busTop + rowEnds.length + (hasLabel ? 1 : 0);
    const nextTop = arrowRow + 1;
    const labelled = new Map<number, boolean>();
    const pendingLabels: { e: FEdge; cc: number; row: number }[] = [];

    for (const s of spans) {
      const bus = busTop + s.row;
      cv.vline(centre(s.p), top + 2, bus);
      cv.hline(bus, s.lo, s.hi);
      for (const c of succs(s.p)) {
        const cc = centre(c);
        if (c.dummy) cv.vline(cc, bus, nextTop);
        else {
          cv.vline(cc, bus, arrowRow);
          cv.put(arrowRow, cc, "▼");
        }
        const e = gapEdges.find((g) => g.from === s.p.id && g.to === c.id);
        if (e?.label) pendingLabels.push({ e, cc, row: arrowRow - 1 });
      }
    }
    // Labels last, once every line in the gap is drawn: the first label into
    // a box goes right of its arrow, the second left; each only where it
    // covers no line and doesn't touch another label.
    const taken: [number, number, number][] = [];
    const free = (row: number, a: number, b: number) =>
      a >= 0 && ![...Array(b - a + 1).keys()].some((k) => cv.has(row, a + k)) && !taken.some(([r, x, y]) => r === row && a <= y + 1 && b >= x - 1);
    for (const { e, cc, row } of pendingLabels) {
      const w = strWidth(e.label);
      // The same sides the layout made room for: the first labelled arrow
      // into a box on the right, the second on the left.
      const second = incoming(nodes[e.to]).indexOf(e) === 1 || labelled.get(cc);
      const sides = second ? [cc - 2 - w + 1, cc + 2] : [cc + 2, cc - 2 - w + 1];
      const col = sides.find((c) => free(row, c, c + w - 1));
      if (col === undefined) {
        unplaced.push(e);
        continue;
      }
      cv.put(row, col, e.label);
      taken.push([row, col, col + w - 1]);
      labelled.set(cc, true);
    }
    top = nextTop;
  }

  let art = cv.render();
  if (notes.length) {
    art += "\n\n" + notes.map((e) => `↺ ${nodes[e.from].label} → ${nodes[e.to].label}${e.label ? `: ${e.label}` : ""}`).join("\n");
  }
  // An arrow spanning layers runs through hidden routing points: name the
  // box it starts from.
  const origin = (n: FNode): FNode => (n.dummy ? origin(preds(n)[0] ?? n) : n);
  const lost = unplaced.map((e) => `${e.label}” (${origin(nodes[e.from]).label} → ${nodes[e.to].label}`);
  return { art, lost };
}

interface Bus { x: number; to: { id: number; x: number }[] }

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
  const same = (a: number[], b: number[]) => a.length === 1 && b.length === 1 && a[0] === b[0];
  // Horizontal lines in one row may only meet when both go into the same box.
  const fits = (hs: H[], h: H) => hs.every((o) => o.bus === h.bus || o.row !== h.row || h.a > o.b + 1 || o.a > h.b + 1 || o.tag === h.tag);
  const cost = (rows: number[]) => {
    const { vs, hs } = segs(rows);
    let overlaps = 0, crossings = 0;
    for (let i = 0; i < vs.length; i++)
      for (let j = i + 1; j < vs.length; j++) {
        const [v, w] = [vs[i], vs[j]];
        if (v.bus !== w.bus && v.x === w.x && v.from <= w.to && w.from <= v.to && !same(v.tags, w.tags)) overlaps++;
      }
    for (const v of vs)
      for (const h of hs) {
        if (v.bus === h.bus || v.x < h.a || v.x > h.b || h.row < v.from || h.row > v.to) continue;
        const end = v.x === h.a || v.x === h.b;
        const touching = h.row === v.from || h.row === v.to;
        if (same(v.tags, [h.tag]) && (end || touching)) continue; // joins the line into the same box
        if (touching) overlaps++; // a line ending on another runs into it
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
    } else need(Math.min(m.from, m.to), Math.max(m.from, m.to), w + 4);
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
    body.push(() => {
      if (m.text) cv.put(r, lo + Math.max(2, Math.floor((hi - lo - strWidth(m.text)) / 2) + 1), m.text);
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
    // Share the width out, giving any remainder to the leftmost boxes.
    const free = W - (row.length - 1);
    const base = Math.floor(free / row.length);
    let x = 0;
    const centres: number[] = [];
    row.forEach((t, i) => {
      const w = base + (i < free % row.length ? 1 : 0);
      cv.labelBox(top, x, t, w);
      centres.push(x + Math.floor(w / 2));
      x += w + 1;
    });
    if (prevCentres.length) {
      // Single box above or below: one arrow in the middle. Otherwise
      // connect each box above to the box directly below it.
      const from = prevCentres.length === 1 || centres.length === 1 ? [Math.floor(W / 2)] : prevCentres;
      for (const c of from) {
        cv.vline(c, top - 3, top - 1);
        cv.put(top - 1, c, "▼");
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
