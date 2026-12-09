// A git graph: branches as rows of commits, where each branched off and
// what was merged into it. For "what am I rebasing?" and "is everything
// pushed?": the shape of the history, not every commit.
//
//   release: r1, r2, r3
//   DM-5718: from r1, a, merge r2, b, merge r3, here
//
//   release  ●───●───●
//            │   │   └───┐
//   DM-5718  └───●───●───●───●  ▶ here
//
// An item is a commit's name (a reference: not drawn), "from X" (the branch
// starts at commit X), "merge X" (a merge commit bringing in X), "..." (a
// run of commits not shown), "here" (where you are: after the last commit,
// or on the commit before it) or "(words)", written after the branch's end.

import { Canvas, strWidth } from "./canvas";
import { lines } from "./charts";

export const GITGRAPH_WIDTH = 80;
const MAX_STEP = 4;
const MIN_STEP = 2;

interface Commit { id: string; branch: number; deps: string[]; gap: boolean; here: boolean; unit: number }
interface Branch { name: string; commits: string[]; from: string | null; note: string; hereAtEnd: boolean }

export function readGitgraph(src: string): { branches: Branch[]; commits: Map<string, Commit>; problems: string[] } {
  const branches: Branch[] = [];
  const commits = new Map<string, Commit>();
  const problems: string[] = [];
  let anon = 0;
  for (const line of lines(src)) {
    const i = line.indexOf(":");
    if (i < 0) continue;
    const b: Branch = { name: line.slice(0, i).trim(), commits: [], from: null, note: "", hereAtEnd: false };
    const bi = branches.push(b) - 1;
    let prev: string | null = null;
    let pendingFrom: string | null = null;
    // Commas inside (…) are the note's own.
    const items = line.slice(i + 1).split(/,(?![^(]*\))/).map((s) => s.trim()).filter(Boolean);
    const isNote = (s: string) => /^\(.*\)$/.test(s);
    items.forEach((item, k) => {
      const add = (id: string, deps: string[], gap = false) => {
        if (commits.has(id)) problems.push(`“${id}” is named twice; the second, in “${b.name}”, is drawn as another commit.`);
        const key = commits.has(id) ? `${id}\u0000${anon++}` : id;
        commits.set(key, { id: key, branch: bi, deps: [...(prev ? [prev] : []), ...(pendingFrom ? [pendingFrom] : []), ...deps], gap, here: false, unit: 0 });
        b.commits.push(key);
        prev = key;
        pendingFrom = null;
      };
      let m: RegExpExecArray | null;
      if ((m = /^from\s+(.+)$/i.exec(item))) {
        if (b.commits.length) problems.push(`“${item}” in “${b.name}” comes after its first commit: put it first.`);
        else [b.from, pendingFrom] = [m[1]!.trim(), m[1]!.trim()];
      } else if ((m = /^merge\s+(.+)$/i.exec(item))) add(`merge ${m[1]!.trim()} ${anon++}`, [m[1]!.trim()]);
      else if (/^(\.{3}|…)$/.test(item)) add(`gap ${anon++}`, [], true);
      else if (/^here$/i.test(item)) {
        if (items.slice(k + 1).every(isNote) || !prev) b.hereAtEnd = true;
        else commits.get(prev)!.here = true;
      } else if ((m = /^\((.*)\)$/.exec(item))) b.note = m[1]!.trim();
      else add(item, []);
    });
  }
  // A reference to a commit that isn't anywhere.
  for (const c of commits.values()) {
    c.deps = c.deps.filter((d) => {
      if (commits.has(d)) return true;
      problems.push(`“${d}”, which “${branches[c.branch]!.name}” starts from or merges, isn't a commit in any branch.`);
      return false;
    });
  }
  // Each commit one step right of everything it comes after. For room, a
  // commit also comes after the merges of the commit before it on its
  // branch, so lines to merges never share a stretch of row; when that
  // can't be (a loop), only what the source says counts.
  const after = new Map<string, string[]>();
  for (const c of commits.values()) after.set(c.id, [...c.deps]);
  for (const c of commits.values()) {
    if (!c.id.startsWith("merge ")) continue;
    const merged = c.deps[c.deps.length - 1];
    const own = merged ? branches[commits.get(merged)!.branch]!.commits : [];
    const next = merged ? own[own.indexOf(merged) + 1] : undefined;
    if (next && commits.get(next)!.branch !== c.branch) after.get(next)!.push(c.id);
  }
  const place = (deps: Map<string, string[]>): Map<string, number> | null => {
    const unitOf = new Map<string, number>();
    const visiting = new Set<string>();
    let loop = false;
    const unit = (id: string): number => {
      if (unitOf.has(id)) return unitOf.get(id)!;
      if (visiting.has(id)) return (loop = true), 0;
      visiting.add(id);
      const ds = deps.get(id)!;
      const u = ds.length ? Math.max(...ds.map(unit)) + 1 : 0;
      visiting.delete(id);
      unitOf.set(id, u);
      return u;
    };
    for (const id of commits.keys()) unit(id);
    return loop ? null : unitOf;
  };
  const placed = place(after) ?? place(new Map([...commits.values()].map((c) => [c.id, c.deps])));
  if (!placed) problems.push("The branches loop back on themselves.");
  for (const c of commits.values()) c.unit = placed?.get(c.id) ?? 0;
  return { branches, commits, problems: [...new Set(problems)] };
}

function layout(src: string) {
  const g = readGitgraph(src);
  const nameW = Math.max(0, ...g.branches.map((b) => strWidth(b.name)));
  const left = nameW + 2;
  const units = Math.max(0, ...[...g.commits.values()].map((c) => c.unit));
  const tail = Math.max(0, ...g.branches.map((b) => (b.hereAtEnd ? 8 : 0) + (b.note ? strWidth(b.note) + 4 : 0)));
  const step = Math.max(MIN_STEP, Math.min(MAX_STEP, Math.floor((GITGRAPH_WIDTH - left - tail - 1) / Math.max(1, units))));
  return { ...g, left, step, width: left + units * step + 1 + tail };
}

export function gitgraphChart(src: string): string {
  const { branches, commits, left, step } = layout(src);
  if (!commits.size) return "";
  const cv = new Canvas();
  const row = (b: number) => b * 2;
  const col = (c: Commit) => left + c.unit * step;
  branches.forEach((b, bi) => {
    cv.put(row(bi), 0, b.name);
    const cs = b.commits.map((id) => commits.get(id)!);
    if (cs.length > 1) cv.hline(row(bi), col(cs[0]!), col(cs[cs.length - 1]!));
  });
  // Where a branch starts: down (or up) the column of the commit it leaves,
  // then along its own row. What a merge brings in: from the commit merged,
  // along the row between the branches, then into the merge commit, so it
  // never runs along a branch's own line.
  for (const c of commits.values()) {
    const own = branches[c.branch]!.commits;
    const at = own.indexOf(c.id);
    const prev = own[at - 1];
    for (const d of c.deps) {
      if (d === prev) continue;
      const from = commits.get(d)!;
      if (at === 0) {
        cv.vline(col(from), row(from.branch), row(c.branch));
        cv.hline(row(c.branch), col(from), col(c));
      } else {
        const between = row(c.branch) + (from.branch < c.branch ? -1 : 1);
        cv.vline(col(from), row(from.branch), between);
        cv.hline(between, col(from), col(c));
        cv.vline(col(c), between, row(c.branch));
      }
    }
  }
  for (const c of commits.values()) {
    const at = col(c);
    if (c.gap) cv.put(row(c.branch), at - Math.min(1, step - 1), "···".slice(0, Math.min(3, step + 1)));
    else cv.put(row(c.branch), at, c.here ? "▶" : "●");
  }
  branches.forEach((b, bi) => {
    const last = b.commits.length ? col(commits.get(b.commits[b.commits.length - 1]!)!) : left;
    const tail = [b.hereAtEnd ? "▶ here" : "", b.note ? `(${b.note})` : ""].filter(Boolean).join("  ");
    if (tail) cv.put(row(bi), last + 3, tail);
  });
  return cv.render();
}

export function gitgraphWarnings(src: string): string[] {
  const { problems, branches, width } = layout(src);
  const out = [...problems];
  if (!branches.length) out.push("No branches: add a line like “main: a, b, c”, then “feature: from a, d, merge c”.");
  if (width > GITGRAPH_WIDTH) out.push(`The graph is ${width} characters wide, more than ${GITGRAPH_WIDTH}: show fewer commits, using ... for a run of them.`);
  return out;
}

/** In plain English: each branch, where it starts, its commits and merges. */
export function gitgraphInWords(src: string): string {
  const { branches, commits } = readGitgraph(src);
  if (!branches.length) return "Git graph with nothing in it.";
  const name = (id: string) => (commits.get(id)?.gap ? "more commits" : id.replace(/\u0000\d+$/, ""));
  const says = branches.map((b) => {
    const cs = b.commits.map((id) => commits.get(id)!);
    const items = cs.map((c) => (c.id.startsWith("merge ") ? `a merge of ${c.deps[c.deps.length - 1] ? name(c.deps[c.deps.length - 1]!) : "another branch"}` : name(c.id)) + (c.here ? " (you are here)" : ""));
    const start = b.from ? ` starts from ${b.from} and` : "";
    const end = [b.hereAtEnd ? " You are here." : "", b.note ? ` ${b.note}.` : ""].join("");
    return `${b.name}${start} has ${items.length} commit${items.length === 1 ? "" : "s"}${items.length ? `: ${items.join(", ")}` : ""}.${end}`;
  });
  return [`Git graph of ${branches.length} branch${branches.length === 1 ? "" : "es"}.`, ...says].join(" ");
}
