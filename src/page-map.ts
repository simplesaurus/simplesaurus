// The page map: where the open document's pages start, in terms an agent
// can act on. The app saves one after each layout; `simplesaurus pages
// <doc>` reads it. It carries a hash of the text it was made from.

import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { hash as textHash } from "./diagrams/format";
import { layoutOf, type PageBreak } from "./pagination";

/** A block in a few words: a table by its header row. */
function describeBlock(n: PMNode | null | undefined): string {
  if (!n) return "";
  if (n.type.name === "table" && n.firstChild) {
    const cells: string[] = [];
    n.firstChild.forEach((c) => cells.push(c.textContent.trim()));
    return cells.join(" | ");
  }
  return n.textContent.replace(/\s+/g, " ").trim();
}

/** What the page map says about each break, in terms an agent can act on. */
export function pageMap(doc: PMNode, breaks: PageBreak[], md: string) {
  const headings: { pos: number; text: string }[] = [];
  doc.forEach((n, p) => {
    if (n.type.name === "heading") headings.push({ pos: p, text: n.textContent });
  });
  return {
    version: 1,
    hash: textHash(md),
    layout: layoutOf(doc).layout,
    pages: breaks.length + 1,
    measured: new Date().toISOString(),
    breaks: breaks.map((b) => {
      const $p = doc.resolve(Math.min(b.pos, doc.content.size));
      const node = doc.nodeAt(b.pos);
      const top = $p.depth > 0 ? $p.node(1) : node;
      let kind = node?.type.name ?? "block";
      let text = node?.textContent ?? "";
      let part: number | undefined;
      if (b.line !== undefined) {
        kind = "code-line";
        part = b.line + 1;
        text = text.split("\n")[b.line] ?? "";
      } else if ($p.depth > 0 && $p.parent.type.name === "table") {
        kind = "table-row";
        part = $p.index() + 1;
        // Cells apart, as in the file's table row.
        const cells: string[] = [];
        node?.forEach((c) => cells.push(c.textContent.trim()));
        text = cells.join(" | ");
      } else if ($p.depth > 0) {
        kind = "list-item";
        part = $p.index() + 1;
      }
      return {
        page: b.page + 1,
        kind,
        ...(part !== undefined ? { part } : {}),
        text: text.replace(/\s+/g, " ").trim().slice(0, 100),
        // The block it's in (for a row, item or line), and the section.
        within: part !== undefined ? describeBlock(top).slice(0, 60) : undefined,
        section: headings.filter((h) => h.pos < b.pos).pop()?.text ?? "",
        emptyAtEndOfPreviousPage: Math.round(b.fill),
      };
    }),
  };
}
