// Reading a drawing by its columns, for laws about diagrams and charts:
// a drawing lines up by the width of its characters in a monospace font,
// not by how many there are.
import { charWidth } from "../../src/diagrams/canvas";

/** A line of a drawing as its columns: a wide character fills two (the
 *  second ""), and a joining mark stays with the letter before it. */
export function columns(line: string): string[] {
  const out: string[] = [];
  for (const ch of line) {
    const w = charWidth(ch);
    if (w === 0 && out.length) out[out.length - 1] += ch;
    else out.push(ch, ...(w === 2 ? [""] : []));
  }
  return out;
}

/** How many of `chars` are in a piece of a drawing. */
export const count = (s: string, chars: string) => [...s].filter((c) => chars.includes(c)).length;

/** What no drawing has: a line that ends in a space, or a blank line at
 *  its start or its end. The lines that break this, if any. */
export function untidy(art: string): string[] {
  const rows = art.split("\n");
  return [...rows.filter((r) => r !== r.trimEnd()), ...(art !== "" && (rows[0] === "" || rows.at(-1) === "") ? ["a blank line at the start or the end"] : [])];
}
