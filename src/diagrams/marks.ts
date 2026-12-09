// Status marks: a word in a diagram's source ("done", "failed", "here")
// drawn as one character, with a key under the drawing naming the marks it
// uses. One registry, so every kind that shows status (a grid's cells, a
// lane's points) uses the same words, characters, plain characters for
// export and names for a screen reader. A new mark is a row here.
//
// Colour isn't used: a code block in a terminal, a Markdown viewer and a
// plain-text export have none, and a mark has to read the same in all of
// them. Every character is one cell wide, so columns stay where they are.

export interface Mark {
  /** What is drawn. */
  glyph: string;
  /** The same in characters every code font has (ascii.ts). */
  plain: string;
  /** Its meaning, in the key and in plain English. */
  name: string;
  /** Words in a source that give this mark, lower case; the first is its name. */
  words: string[];
  /** How a marked box's border is drawn, when not the usual single line. */
  border?: "double" | "dashed";
}

export const MARKS: Mark[] = [
  { glyph: "✓", plain: "+", name: "done", words: ["done", "ok", "pass", "passed", "merged", "green", "yes", "success"] },
  { glyph: "✗", plain: "x", name: "failed", words: ["failed", "fail", "red", "error", "conflict", "no"] },
  { glyph: "◌", plain: "o", name: "waiting", words: ["waiting", "pending", "running", "queued", "draft", "todo"] },
  { glyph: "!", plain: "!", name: "warning", words: ["warning", "warn", "blocked", "flaky"] },
  { glyph: "▶", plain: ">", name: "here", words: ["here", "now", "current", "next"], border: "double" },
  { glyph: "+", plain: "+", name: "new", words: ["new", "added"] },
  { glyph: "×", plain: "x", name: "gone", words: ["gone", "removed", "deleted"], border: "dashed" },
  { glyph: "·", plain: ".", name: "not run", words: ["-", "skip", "skipped", "n/a", "none"], border: "dashed" },
];

const BY_WORD = new Map(MARKS.flatMap((m) => m.words.map((w) => [w, m] as const)));

/** A piece of source text read for a mark at its start. */
export interface Marked {
  mark: Mark | null;
  /** The word as written, when there is a mark ("merged"). */
  word: string;
  /** The text after the mark word ("76", "CI"). */
  rest: string;
}

/** "failed 2/67" → the failed mark, "failed", "2/67". Text that doesn't
 *  start with a mark word is all rest. A word ends at a space or a colon:
 *  "failed: CI" works as "failed CI". */
export function readMark(text: string): Marked {
  const t = text.trim();
  const m = /^(\S+?)(?::|\s|$)\s*(.*)$/.exec(t);
  const mark = m ? (BY_WORD.get(m[1]!.toLowerCase()) ?? null) : null;
  return mark ? { mark, word: m![1]!, rest: m![2]!.trim() } : { mark: null, word: "", rest: t };
}

/** Each mark used, once, in the registry's order, named by the word first
 *  written for it ("merged", not "done"), or by its name for "-". */
export function marksUsed(used: Marked[]): { mark: Mark; said: string }[] {
  const first = new Map<Mark, string>();
  for (const u of used) if (u.mark && !first.has(u.mark)) first.set(u.mark, u.word === "-" ? u.mark.name : u.word.toLowerCase());
  return MARKS.filter((m) => first.has(m)).map((m) => ({ mark: m, said: first.get(m)! }));
}

/** The key under a drawing: "✓ merged   ✗ conflict". */
export function markKey(used: Marked[]): string {
  return marksUsed(used)
    .map(({ mark, said }) => `${mark.glyph} ${said}`)
    .join("   ");
}

/** A marked piece in plain English: "done, 76". */
export const markInWords = (m: Marked): string => [m.mark ? (m.word === "-" ? m.mark.name : m.word.toLowerCase()) : "", m.rest].filter(Boolean).join(", ");

/** Text with each `{…}` blanked out, the same length: for finding the ": "
 *  that starts an arrow's label without taking the one in "{failed: CI}". */
export const outsideBraces = (s: string) => s.replace(/\{[^{}]*\}/g, (m) => "\u0000".repeat(m.length));

/** A box's name with a status after it in braces: "!4401 {failed: CI}" is
 *  the box "!4401", failed, with "CI" written after its name. Braces that
 *  don't start with a status word are part of the name. */
export function readBoxMark(text: string): { name: string; marked: Marked | null } {
  const m = /^(.*?)\s*\{([^{}]*)\}\s*$/.exec(text.trim());
  if (m && m[1]) {
    const marked = readMark(m[2]!);
    if (marked.mark) return { name: m[1].trim(), marked };
  }
  return { name: text.trim(), marked: null };
}

/** A box's label with its mark: "✗ !4401 · CI". */
export const markedLabel = (name: string, marked: Marked | null): string =>
  marked?.mark ? `${marked.mark.glyph} ${name}${marked.rest ? ` · ${marked.rest}` : ""}` : name;

/** How a marked box's border is drawn: double where you are, dashed for
 *  what is gone. */
export const borderOf = (marked: Marked | null) => marked?.mark?.border ?? null;
