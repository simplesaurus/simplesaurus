// Work done over the whole document, a block at a time and remembered per
// block. An edit makes new nodes only along the path it touches: every
// other top-level block is the same object before and after, so typing in
// one paragraph re-scans that paragraph, not the document.

import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model";

/** `scan(block, at, out)` adds what it finds in one top-level block to
 *  `out`, with positions counted from `at` (the block's own position).
 *  The result is every block's findings, in document order; asking again
 *  for the same document costs nothing. */
export function perBlock<T>(scan: (block: PMNode, at: number, out: T[]) => void, shift: (item: T, by: number) => T): (doc: PMNode) => T[] {
  const blocks = new WeakMap<PMNode, T[]>();
  const docs = new WeakMap<PMNode, T[]>();
  return (doc) => {
    const hit = docs.get(doc);
    if (hit) return hit;
    const out: T[] = [];
    doc.forEach((block, at) => {
      let found = blocks.get(block);
      if (!found) {
        found = [];
        scan(block, 0, found);
        blocks.set(block, found);
      }
      for (const f of found) out.push(at ? shift(f, at) : f);
    });
    docs.set(doc, out);
    return out;
  };
}

/** `doc.descendants(f)` for one top-level block at `at`: the block itself,
 *  then (unless `f` returns false for it) everything inside it. */
export function descend(block: PMNode, at: number, f: (node: PMNode, pos: number) => boolean | void) {
  if (f(block, at) !== false) block.descendants((n, p) => f(n, at + 1 + p));
}

/** Text carrying a mark, with where it is. */
export interface MarkedText {
  node: PMNode;
  pos: number;
  mark: Mark;
}

/** Every piece of text in a document that carries a mark `pick` chooses
 *  (references to figures, links to headings), in document order: found a
 *  block at a time, so asking after a key was typed looks through the
 *  block typed in and no other. */
export function markedText(pick: (mark: Mark) => boolean): (doc: PMNode) => MarkedText[] {
  return perBlock<MarkedText>(
    (block, at, out) =>
      descend(block, at, (node, pos) => {
        const mark = node.isText ? node.marks.find(pick) : undefined;
        if (mark) out.push({ node, pos, mark });
      }),
    (item, by) => ({ ...item, pos: item.pos + by }),
  );
}
