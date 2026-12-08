// Opening a long document in pieces (app.ts): the editor is made with its
// start, so it's on screen at once, and the rest goes in a section at a
// time in the moments after. The pieces must make exactly the document the
// whole file would, so a piece only ever ends where a block starts that
// can't belong to what's before it: a heading, or a plain paragraph (a line
// at the left margin starting with a letter, after a blank line: that ends
// any list, quote, table or footnote above it). Never inside a code fence
// or a comment.
//
// What the start needs from the end of the file goes with it: footnote
// definitions (so citations read right at once) and the hidden blocks
// (layout, attachments, diagram sources). The later pieces go in before
// those, where they were.

export interface Opening {
  /** The editor's first content: the first sections, then `tail`. */
  head: string;
  /** The end of the file moved up with the start ("" when none). */
  tail: string;
  /** The other sections, in order, to go in before the tail. */
  rest: string[];
}

/** Below this, a document opens whole. */
export const SPLIT_FROM = 20_000;
/** About a screenful and more, then pieces about this size. */
const FIRST = 1_500;
const PIECE = 800;

const FENCE = /^ {0,3}(`{3,}|~{3,}|\$\$)/;
/** At the start of the line: indented, it may be inside a list item. */
const HEADING = /^#{1,6}(\s|$)/;
const DEFINITION = /^ {0,3}\[\^?[^\]\n]+\]:/;
/** A plain paragraph's first line (not a list item, quote, table or code). */
const PARAGRAPH = /^\p{L}/u;

export interface Block {
  text: string;
  heading: boolean;
  paragraph: boolean;
  /** Its lines in the file: `from` up to (not including) `to`. */
  from: number;
  to: number;
}

/** The file's top-level blocks (separated by blank lines), each with
 *  whether a heading starts it, keeping code fences and comments whole. */
export function blocks(md: string): Block[] {
  const out: Block[] = [];
  let cur: string[] = [];
  let at = 0;
  let fence: string | null = null;
  let comment = false;
  const end = () => {
    if (cur.length) out.push({ text: cur.join("\n"), heading: HEADING.test(cur[0]!), paragraph: PARAGRAPH.test(cur[0]!), from: at - cur.length, to: at });
    cur = [];
  };
  for (const line of md.split("\n")) {
    at++;
    if (fence) {
      cur.push(line);
      const m = FENCE.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length && line.trim() === m[1]) fence = null;
      continue;
    }
    if (comment) {
      cur.push(line);
      if (line.includes("-->")) comment = false;
      continue;
    }
    // (`at` counts this line already: a block ended here stops before it.)
    if (!line.trim()) {
      at--;
      end();
      at++;
      continue;
    }
    // A heading line always starts a block of its own.
    if (HEADING.test(line) && cur.length) {
      at--;
      end();
      at++;
    }
    cur.push(line);
    const f = FENCE.exec(line);
    // (Maths opened and closed on one line, "$$x^2$$", opens nothing.)
    if (f && !(f[1]![0] === "$" && line.indexOf("$$", line.indexOf("$$") + 2) > 0)) fence = f[1]!;
    else if (line.trimStart().startsWith("<!--") && !line.includes("-->")) comment = true;
  }
  end();
  return out;
}

/** How to open `md`: whole (no `rest`) unless it's long. */
export function splitForOpening(md: string): Opening {
  if (md.length < SPLIT_FROM) return { head: md, tail: "", rest: [] };
  const all = blocks(md);
  // The end: footnote and link definitions and hidden blocks, back to the
  // first block that's neither.
  let t = all.length;
  while (t > 0 && (DEFINITION.test(all[t - 1].text) || all[t - 1].text.trimStart().startsWith("<!--"))) t--;
  const body = all.slice(0, t);
  // A definition in the body (not at the end with the rest): opened whole.
  // A piece is read with the end alone, so a reference in another piece
  // to that definition would be read, and saved, as plain text. (A source
  // entry is never there: forEditor moves those to the end. A link's
  // definition can be.)
  if (body.some((b) => DEFINITION.test(b.text))) return { head: md, tail: "", rest: [] };
  const tail = all.slice(t).map((b) => b.text).join("\n\n");
  // Pieces: whole sections while they fit; a long section is cut before
  // a plain paragraph.
  const pieces: string[] = [];
  let cur = "";
  for (const b of body) {
    const limit = pieces.length ? PIECE : FIRST;
    if (cur && cur.length >= limit && (b.heading || b.paragraph)) {
      pieces.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${b.text}` : b.text;
  }
  if (cur) pieces.push(cur);
  if (pieces.length < 2) return { head: md, tail: "", rest: [] };
  const [first, ...rest] = pieces;
  return { head: tail ? `${first}\n\n${tail}\n` : `${first}\n`, tail, rest };
}
