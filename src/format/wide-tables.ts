// Tables too wide for the page. A table row written plainly (`| a | b |`)
// of about TABLE_WIDTH characters fills the text's width in the editor; a
// wider table scrolls sideways there, is squeezed into narrow columns on
// pages, and in the file is one long line a row. `simplesaurus check` lists
// each one, and the command warns when it writes one, so an agent hears of
// it (the skill's rule alone wasn't followed).

import { DELIMITER, TABLE_ROW, cells, lines } from "./targets";

/** The longest a table row may be, written with one space each side of
 *  its pipes; also the widest table table-form.ts lines up in the file. */
export const TABLE_WIDTH = 100;

export interface WideTable {
  /** Its heading row's cells, to name it by. */
  head: string[];
  /** Its longest row, written plainly, in characters. */
  width: number;
  columns: number;
}

/** A row's length written plainly: `| a | b |`. */
const plainWidth = (row: string[]) => 1 + row.reduce((n, c) => n + [...c].length + 3, 0);

/** The tables in `md` (outside code blocks) wider than TABLE_WIDTH. */
export function wideTables(md: string): WideTable[] {
  const ls = lines(md);
  const out: WideTable[] = [];
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i]!;
    const next = ls[i + 1];
    if (l.code || !TABLE_ROW.test(l.text) || !next || next.code || !DELIMITER.test(next.text)) continue;
    const head = cells(l.text);
    let width = plainWidth(head);
    for (i += 2; i < ls.length && !ls[i]!.code && TABLE_ROW.test(ls[i]!.text); i++) width = Math.max(width, plainWidth(cells(ls[i]!.text)));
    i--;
    if (width > TABLE_WIDTH) out.push({ head, width, columns: head.length });
  }
  return out;
}

/** What to tell whoever wrote it: which table, and how to make it fit. */
export function wideTableProblem(t: WideTable): string {
  const name = t.head.slice(0, 3).join(" | ") + (t.head.length > 3 ? " | …" : "");
  return (
    `The table “${name}” is too wide: its longest row is ${t.width} characters (${t.columns} columns), and a row over ${TABLE_WIDTH} doesn't fit the page. ` +
    "Keep each row under that: fewer columns (split it into two tables, or drop a column), short cells (a few words, a number or a name), and anything that needs a sentence in the text after the table, " +
    "or write each row as a bold line with labelled lines under it (`**Name**`, then `- Status: …`)."
  );
}
