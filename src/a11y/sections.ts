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

/** The start of a block's text, without building all of it. */
const opening = (node: PMNode) => node.textBetween(0, Math.min(node.content.size, 120), " ");

/** One block as a section (null for a hidden one). `before`: the block above it. */
export function sectionFor(doc: PMNode, node: PMNode, pos: number, index: number, before: PMNode | null): Section | null {
  if (hidden(node)) return null;
  const entry = NODES[node.type.name];
  const stop = stopOf(node);
  if (node.type.name === "paragraph" && stop === null) {
    // A paragraph straight under a heading has that heading as its title.
    const title = before?.type.name === "heading" ? before.textContent.trim() : "";
    const start = title ? "" : opening(node);
    return { index, pos, node, stop, name: title || (start.trim() ? `Paragraph starting ${firstWords(start)}` : "Empty paragraph"), get spoken() { return node.textContent; } };
  }
  if (stop === "diagram") {
    const link = findLinks(doc).find((l) => l.block === pos);
    // From its source where it has one; a drawing made by hand is its words.
    const spoken = link ? diagramInWords(link.kind, link.source) : `${drawingInWords(node.textContent)}.`;
    return { index, pos, node, stop, name: spoken.split(". ")[0]!.replace(/\.$/, ""), spoken, art: node.textContent };
  }
  return { index, pos, node, stop, name: entry?.says?.(node) ?? firstWords(opening(node)), get spoken() { return entry?.spoken?.(node) ?? node.textContent; } };
}

const cache = new WeakMap<PMNode, Section[]>();

/** The sections of `doc`, in order. Hidden blocks aren't sections. */
export function sectionsOf(doc: PMNode): Section[] {
  const hit = cache.get(doc);
  if (hit) return hit;
  const out: Section[] = [];
  let before: PMNode | null = null;
  doc.forEach((node, pos, index) => {
    const s = sectionFor(doc, node, pos, index, before);
    if (s) {
      out.push(s);
      before = node;
    }
  });
  cache.set(doc, out);
  return out;
}

/** The section the block at `index` is (or the nearest after it, then before). */
export function sectionAt(doc: PMNode, index: number): Section | null {
  // (Looked for from the block itself: a long document's whole list isn't made for one of them.)
  let before: PMNode | null = null;
  for (let i = index - 1; i >= 0 && !before; i--) if (!hidden(doc.child(i))) before = doc.child(i);
  let pos = 0;
  for (let i = 0; i < Math.min(index, doc.childCount); i++) pos += doc.child(i).nodeSize;
  for (let i = index; i < doc.childCount; i++) {
    const node = doc.child(i);
    const s = sectionFor(doc, node, pos, i, before);
    if (s) return s;
    pos += node.nodeSize;
  }
  const all = sectionsOf(doc);
  return all[all.length - 1] ?? null;
}
