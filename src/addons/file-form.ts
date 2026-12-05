// An add-on's block in the file: one code block in the add-on's language,
// holding its drawing as text and, under a "── source ──" line, its source,
// so the file shows both the chart and what it is made from, in any editor
// or on GitHub:
//
//   ```gantt
//           2027-01-04                    2027-02-12
//   Design  ████████████
//   Build          ██████████████████████████
//   ── source ──
//   Design: 2027-01-04 -> 2027-01-15
//   Build: 2027-01-11 -> 2027-02-05
//   ```
//
// A block with no "── source ──" line is all source, not drawn yet (written
// by hand, or by an agent): it is drawn when it is next changed, or by
// `simplesaurus addon <id> draw`. In Simplesaurus the add-on draws the
// block (its SVG) in place of the text. The add-on library (addons/sdk.mjs)
// reads and writes the same form. No editor code here: the command imports it.

/** The line between a block's drawing and its source. */
export const SOURCE_LINE = "── source ──";

/** A block's text → its drawing (null: not drawn yet) and its source. */
export function splitBlock(text: string): { art: string | null; source: string } {
  const lines = text.split("\n");
  const at = lines.indexOf(SOURCE_LINE);
  if (at < 0) return { art: null, source: text.replace(/\n+$/, "") };
  return { art: lines.slice(0, at).join("\n"), source: lines.slice(at + 1).join("\n").replace(/\n+$/, "") };
}

/** A block's text: its drawing, the source line, its source. */
export function blockText(art: string, source: string): string {
  return `${art}\n${SOURCE_LINE}\n${source.replace(/\n+$/, "")}`;
}

/** What a drawing shows as text: the add-on's text form, or else nothing
 *  (the source under it is shown anyway). Never a line that would end the
 *  code block, or be taken for the source line. */
export const artOf = (r: { text?: string }) =>
  (r.text ?? "")
    .replace(/\s+$/, "")
    .replace(/^```/gm, "``​`")
    .split("\n")
    .map((l) => (l === SOURCE_LINE ? `${l} ` : l))
    .join("\n");

/** An add-on's block in a file. */
export interface FileBlock {
  /** The whole block, fences and all, as it is in the file. */
  whole: string;
  language: string;
  art: string | null;
  source: string;
}

/** The blocks in `languages` in a file, in order. */
export function addonBlocksIn(md: string, languages: readonly string[]): FileBlock[] {
  if (!languages.length) return [];
  const re = /^```([a-z][a-z0-9-]*)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  return [...md.matchAll(re)].filter((m) => languages.includes(m[1]!)).map((m) => ({ whole: m[0], language: m[1]!, ...splitBlock(m[2]!.replace(/\n$/, "")) }));
}

/** The block's fenced text for the file. */
export const fenced = (language: string, art: string, source: string) => "```" + language + "\n" + blockText(art, source) + "\n```";

/** `md` with each block not drawn yet, or drawn differently from what its
 *  source now draws (edited elsewhere), drawn: `draw` gives the drawing
 *  (null: leave it, it can't be drawn). */
export async function drawBlocks(md: string, languages: readonly string[], draw: (language: string, source: string) => Promise<string | null>): Promise<{ md: string; drawn: number }> {
  let out = md;
  let drawn = 0;
  for (const b of addonBlocksIn(md, languages)) {
    const art = await draw(b.language, b.source);
    if (art === null || art === b.art) continue;
    out = out.replace(b.whole, fenced(b.language, art, b.source));
    drawn++;
  }
  return { md: out, drawn };
}
