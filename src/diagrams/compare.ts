// Two or three versions of one diagram, drawn together: before and after a
// rebase, a move, a resize, a fix. The source is each version's source in
// turn, a line starting with --- before each (after it, the version's
// title: "--- After the rebase"). Side by side when they fit in 80 columns,
// otherwise one above the other.
//
// With two versions of a flowchart or state diagram, a box only in the
// second is marked new and one only in the first gone (a box already
// marked keeps its own mark), so what changed shows without saying it.

import { strWidth } from "./canvas";
import { diagramWarnings, render, type DiagramKind } from "./render";
import { outsideBraces, readBoxMark } from "./marks";

export const COMPARE_WIDTH = 80;
const GAP = 4;

interface Version { title: string; source: string }

export function readVersions(src: string): Version[] {
  const out: Version[] = [];
  let cur: Version | null = null;
  for (const line of src.split("\n")) {
    const m = /^\s*---(.*)$/.exec(line);
    if (m) out.push((cur = { title: m[1]!.trim(), source: "" }));
    else if (cur) cur.source += `${line}\n`;
    else if (line.trim()) out.push((cur = { title: "", source: `${line}\n` }));
  }
  const named = out.filter((v) => v.source.trim());
  const defaults = named.length === 2 ? ["Before", "After"] : named.map((_, i) => `Version ${i + 1}`);
  return named.map((v, i) => ({ title: v.title || defaults[i]!, source: v.source.trimEnd() }));
}

const ARROW = /(\s*(?:->|\.\.>)\s*)/;

/** Each box name in a flowchart's or state diagram's source. */
function boxNames(src: string): Set<string> {
  const names = new Set<string>();
  rewriteBoxes(src, (name) => (names.add(name), null), true);
  return names;
}

/** The source with each unmarked box (each box, with `all`) passed to
 *  `mark`, which may give a status word to put after it. */
function rewriteBoxes(src: string, mark: (name: string) => string | null, all = false): string {
  return src
    .split("\n")
    .map((line) => {
      const parts = line.split(ARROW);
      if (parts.length < 3) return line;
      let label = "";
      const last = parts[parts.length - 1]!;
      const colon = outsideBraces(last).search(/:\s|:$/);
      if (colon >= 0) [parts[parts.length - 1], label] = [last.slice(0, colon), last.slice(colon)];
      for (let i = 0; i < parts.length; i += 2) {
        const p = parts[i]!;
        if (p.trim() === "[*]" || !p.trim()) continue;
        const { name, marked } = readBoxMark(p);
        const word = marked && !all ? null : mark(name);
        if (word) parts[i] = `${p.trimEnd()} {${word}}`;
      }
      return parts.join("") + label;
    })
    .join("\n");
}

const pad = (s: string, w: number) => s + " ".repeat(Math.max(0, w - strWidth(s)));
const widthOf = (art: string) => Math.max(0, ...art.split("\n").map(strWidth));

/** The sources as drawn: with new and gone marked, for two versions of a
 *  flowchart or state diagram. */
export function markedVersions(kind: DiagramKind, src: string): Version[] {
  const vs = readVersions(src);
  if (vs.length !== 2 || (kind !== "flow" && kind !== "state")) return vs;
  const [a, b] = [boxNames(vs[0]!.source), boxNames(vs[1]!.source)];
  return [
    { ...vs[0]!, source: rewriteBoxes(vs[0]!.source, (n) => (b.has(n) ? null : "gone")) },
    { ...vs[1]!, source: rewriteBoxes(vs[1]!.source, (n) => (a.has(n) ? null : "new")) },
  ];
}

export function compareArt(kind: DiagramKind, src: string): string {
  const vs = markedVersions(kind, src).map((v) => ({ title: v.title, art: render(kind, v.source) }));
  if (!vs.length) return "";
  const blocks = vs.map((v) => [v.title, "─".repeat(Math.max(3, strWidth(v.title))), ...v.art.split("\n")]);
  const widths = blocks.map((b) => Math.max(...b.map(strWidth)));
  if (widths.reduce((s, w) => s + w, 0) + GAP * (blocks.length - 1) <= COMPARE_WIDTH) {
    const rows = Math.max(...blocks.map((b) => b.length));
    return Array.from({ length: rows }, (_, r) => blocks.map((b, i) => pad(b[r] ?? "", i === blocks.length - 1 ? 0 : widths[i]! + GAP)).join("").trimEnd()).join("\n");
  }
  return blocks.map((b) => b.join("\n")).join("\n\n");
}

export function compareWarnings(kind: DiagramKind, src: string): string[] {
  const vs = markedVersions(kind, src);
  const out: string[] = [];
  if (vs.length < 2) out.push("Only one version: put a line starting with --- before each version (“--- Before”, “--- After”).");
  if (vs.length > 3) out.push(`${vs.length} versions are hard to compare: show two or three.`);
  for (const v of vs) for (const w of diagramWarnings(kind, v.source)) out.push(`${v.title}: ${w}`);
  const wide = widthOf(compareArt(kind, src));
  if (wide > COMPARE_WIDTH) out.push(`The versions, one above the other, are ${wide} columns wide: shorten labels or lay them out top to bottom.`);
  return out;
}
