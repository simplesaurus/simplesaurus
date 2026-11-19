// Opening a long document in pieces (app.ts): the editor is made with its
// start, so it's on screen at once, and the rest goes in a section at a
// time in the moments after. The pieces must make exactly the document the
// whole file would, so a piece only ever ends before a heading (which
// always starts a new block: no list, quote or paragraph is cut in two),
// never inside a code fence or a comment.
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
const FIRST = 4_000;
const PIECE = 6_000;

const FENCE = /^ {0,3}(`{3,}|~{3,}|\$\$)/;
/** At the start of the line: indented, it may be inside a list item. */
const HEADING = /^#{1,6}(\s|$)/;
const DEFINITION = /^ {0,3}\[\^?[^\]\n]+\]:/;

/** The file's top-level blocks (separated by blank lines), each with
 *  whether a heading starts it, keeping code fences and comments whole. */
function blocks(md: string): { text: string; heading: boolean }[] {
  const out: { text: string; heading: boolean }[] = [];
  let cur: string[] = [];
  let fence: string | null = null;
  let comment = false;
  const end = () => {
    if (cur.length) out.push({ text: cur.join("\n"), heading: HEADING.test(cur[0]) });
    cur = [];
  };
  for (const line of md.split("\n")) {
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
    if (!line.trim()) {
      end();
      continue;
    }
    // A heading line always starts a block of its own.
    if (HEADING.test(line) && cur.length) end();
    cur.push(line);
    const f = FENCE.exec(line);
    if (f) fence = f[1];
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
  const tail = all.slice(t).map((b) => b.text).join("\n\n");
  // Sections: a new one at each heading.
  const sections: string[][] = [];
  for (const b of body) {
    if (b.heading || !sections.length) sections.push([]);
    sections[sections.length - 1].push(b.text);
  }
  const pieces: string[] = [];
  let cur = "";
  for (const s of sections.map((x) => x.join("\n\n"))) {
    const limit = pieces.length ? PIECE : FIRST;
    if (cur && cur.length >= limit) {
      pieces.push(cur);
      cur = "";
    }
    cur = cur ? `${cur}\n\n${s}` : s;
  }
  if (cur) pieces.push(cur);
  if (pieces.length < 2) return { head: md, tail: "", rest: [] };
  const [first, ...rest] = pieces;
  return { head: tail ? `${first}\n\n${tail}\n` : `${first}\n`, tail, rest };
}
