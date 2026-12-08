// A document as sections: each top-level block is one, with a name, a kind
// of stop for movement by structure, and the words that say it (to a
// screen reader as its label, and aloud). Everything that names, labels,
// moves between or reads blocks goes by this list, which goes by the
// registry.
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { findLinks } from "../diagrams/plugin";
import { diagramInWords } from "../diagrams/in-words";
import { NODES, drawingInWords, stopOf, type Stop } from "./registry";

export interface Section {
  /** Which of the document's blocks it is, from 0. */
  index: number;
  pos: number;
  node: PMNode;
  stop: Stop | null;
  /** What it is called: "Heading level 2: Costs", "Paragraph starting The
   *  server keeps", or a paragraph's title when it has one. */
  name: string;
  /** What is said for it when it is read aloud. */
  spoken: string;
  /** A drawing's text, to show beside its description. */
  art?: string;
}

const firstWords = (text: string, n = 3) => {
  const words = text.trim().split(/\s+/);
  return words.slice(0, n).join(" ") + (words.length > n ? "…" : "");
};

/** A paragraph holding only the file's hidden details (comments). */
const hidden = (node: PMNode) => {
  if (node.type.name === "html") return true;
  if (node.type.name !== "paragraph" || !node.childCount) return false;
  let all = true;
  node.forEach((c) => (all &&= c.type.name === "html"));
  return all;
};

const cache = new WeakMap<PMNode, Section[]>();

/** The sections of `doc`, in order. Hidden blocks aren't sections. */
export function sectionsOf(doc: PMNode): Section[] {
  const hit = cache.get(doc);
  if (hit) return hit;
  const drawings = new Map(findLinks(doc).map((l) => [l.block, l]));
  const out: Section[] = [];
  let before: PMNode | null = null;
  doc.forEach((node, pos, index) => {
    if (hidden(node)) return;
    const entry = NODES[node.type.name];
    const stop = stopOf(node);
    let name = entry?.says?.(node) ?? firstWords(node.textContent);
    let spoken = entry?.spoken?.(node) ?? node.textContent;
    let art: string | undefined;
    if (stop === "diagram") {
      const link = drawings.get(pos);
      // From its source where it has one; a drawing made by hand is its words.
      spoken = link ? diagramInWords(link.kind, link.source) : `${drawingInWords(node.textContent)}.`;
      name = spoken.split(". ")[0]!.replace(/\.$/, "");
      art = node.textContent;
    } else if (node.type.name === "paragraph" && stop === null) {
      // A paragraph straight under a heading has that heading as its title.
      const title = before?.type.name === "heading" ? before.textContent.trim() : "";
      name = title || (node.textContent.trim() ? `Paragraph starting ${firstWords(node.textContent)}` : "Empty paragraph");
    }
    out.push({ index, pos, node, stop, name, spoken, ...(art ? { art } : {}) });
    before = node;
  });
  cache.set(doc, out);
  return out;
}

/** The section the block at `index` is (or the nearest after it, then before). */
export function sectionAt(doc: PMNode, index: number): Section | null {
  const all = sectionsOf(doc);
  return all.find((s) => s.index >= index) ?? all[all.length - 1] ?? null;
}
