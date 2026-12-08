// A source entry (a footnote definition, `[^key]: …`) belongs at the end of
// the file, with the others: the list of references is drawn where the
// entries are, so one left in the middle (text added after it by another
// tool, or pasted below it) puts the References heading in the middle of
// the document. On save, and when a file is read for the editor, such
// entries go to the end, before the ones already there.
import { blocks, type Block } from "./opening";

const ENTRY = /^ {0,3}\[\^[^\]\s]+\]:/;
const LINK = /^ {0,3}\[[^\]\n]+\]:/;
const INDENTED = /^(?: {4}|\t)/;
/** A line that ends an entry though no blank line is before it: a list
 *  item, a quote, a table row, a heading, a code fence. */
const OTHER = /^ {0,3}(?:[-*+] |\d+[.)] |>|\||#{1,6}\s|`{3,}|~{3,}|\$\$)/;

type Kind = "entry" | "more" | "end" | "text";

/** What each block is: a source entry, more of the entry above it (an
 *  indented paragraph), something else that lives at the end (a link's
 *  definition, a hidden block), or the document's text. */
function kinds(all: Block[]): Kind[] {
  const out: Kind[] = [];
  for (const b of all) {
    const before = out.at(-1);
    // (An entry with something else straight under it is left where it is:
    // only part of that block is the entry.)
    if (ENTRY.test(b.text) && !b.text.split("\n").some((l) => OTHER.test(l))) out.push("entry");
    else if ((before === "entry" || before === "more") && b.text.split("\n").every((l) => INDENTED.test(l))) out.push("more");
    else if (LINK.test(b.text) || b.text.trimStart().startsWith("<!--")) out.push("end");
    else out.push("text");
  }
  return out;
}

/** `md` with every source entry that has text after it moved to the end
 *  of the text (before the entries and hidden blocks already there). The
 *  same text back when there is none. */
export function definitionsToEnd(md: string): string {
  if (!/^ {0,3}\[\^/m.test(md)) return md;
  const all = blocks(md);
  const kind = kinds(all);
  let end = all.length;
  while (end > 0 && kind[end - 1] !== "text") end--;
  const stray = all.slice(0, end).filter((_, i) => kind[i] === "entry" || kind[i] === "more");
  if (!stray.length) return md;
  const lines = md.split("\n");
  const gone = new Set<number>();
  for (const b of stray) {
    for (let l = b.from; l < b.to; l++) gone.add(l);
    // The blank lines after it go with it.
    for (let l = b.to; l < lines.length && !lines[l]!.trim(); l++) gone.add(l);
  }
  const last = all[end - 1]!;
  const out: string[] = [];
  lines.forEach((line, l) => {
    if (!gone.has(l)) out.push(line);
    if (l === last.to - 1) out.push("", ...stray.flatMap((b, i) => (i ? ["", b.text] : [b.text])));
  });
  return out.join("\n");
}
