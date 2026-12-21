// How a table is written to the file, for someone reading the file as text.
//
// A row of a Markdown table is one line. With the columns lined up (each
// cell padded to the widest in its column) a table of short cells reads as
// a table in any text editor. But one long cell then pads every row to its
// length, and each row wraps over several lines of mostly spaces. So a
// table is lined up when its lines fit in TABLE_WIDTH columns, and written
// with no padding when they don't: each row as short as it can be.
// Every Markdown reader shows the two the same.

import type { Ctx } from "@milkdown/kit/ctx";
import { remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { gfmToMarkdown } from "mdast-util-gfm";
import type { Handle } from "mdast-util-to-markdown";

/** The longest line a lined-up table may have (format/wide-tables.ts). */
export { TABLE_WIDTH } from "./format/wide-tables";
import { TABLE_WIDTH } from "./format/wide-tables";

/** The table writer of GitHub's Markdown, lining columns up or not. */
function writer(align: boolean): Handle {
  for (const ext of gfmToMarkdown({ tablePipeAlign: align }).extensions ?? []) {
    const table = "handlers" in ext ? ext.handlers?.table : undefined;
    if (table) return table as Handle;
  }
  throw new Error("no table writer");
}

/** A table written without padding, its rule line made of three dashes a
 *  column (the writer gives one, which fewer readers take). */
export function tidyRule(table: string): string {
  const lines = table.split("\n");
  if (lines[1]) lines[1] = lines[1].replace(/(:?)-+(:?)/g, "$1---$2");
  return lines.join("\n");
}

const widest = (text: string) => Math.max(...text.split("\n").map((l) => [...l].length));

/** Set up the editor's Markdown writer (before the editor is made). */
export function tableStringify(ctx: Ctx) {
  const [lined, compact] = [writer(true), writer(false)];
  const table: Handle = (node, parent, state, info) => {
    const out = lined(node, parent, state, info);
    return widest(out) <= TABLE_WIDTH ? out : tidyRule(compact(node, parent, state, info));
  };
  ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, handlers: { ...o.handlers, table } }));
}
