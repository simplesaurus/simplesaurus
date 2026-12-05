// An add-on's block in the file, as a diagram's is (diagrams/plugin.ts): its
// drawing as text, in an ordinary ```text block where it was placed, so the
// file shows the chart in any editor or on GitHub; and its source in a
// hidden block at the end of the file (format/meta.ts), linked to the
// drawing by a hash of it:
//
//   ```text
//   Design  ████████
//   Build       ██████████████████
//   ```
//   …
//   <!-- simplesaurus:addon gantt 3f9a1c07
//   Design: 2027-01-04 -> 2027-01-15
//   Build: 2027-01-11 -> 2027-02-05
//   -->
//
// In Simplesaurus the add-on draws it (its SVG); without the add-on, the
// text drawing shows. A block written as source (```gantt, by hand or by an
// agent) is drawn into this form by `drawSourceBlocks`. The add-on library
// (addons/sdk.mjs) reads and writes the same form for commands. No editor
// code here: the command imports it.

import { hash } from "../diagrams/format";
import { parseMeta, writeMeta } from "../format/meta";

export { hash };

export interface AddonSource {
  language: string;
  hash: string;
  source: string;
}

/** A hidden block's text → an add-on block's source, or null. */
export function parseAddonComment(value: string): AddonSource | null {
  const meta = parseMeta(value);
  const m = meta?.kind === "addon" ? /^([a-z][a-z0-9-]*)\s+([0-9a-f]{8})$/.exec(meta.head) : null;
  return m ? { language: m[1]!, hash: m[2]!, source: meta!.body } : null;
}

export function makeAddonComment(language: string, art: string, source: string): string {
  return writeMeta("addon", `${language} ${hash(art)}`, source);
}

/** What a drawing shows as text: the add-on's text form, or else its
 *  source, so the file always reads. */
export const artOf = (r: { text?: string }, source: string) => (r.text?.trimEnd() || source.trimEnd()).replace(/^```/gm, "``​`");

/** An add-on block in a file: its source's hidden block, and its drawing's
 *  ```text block (null if gone). */
export interface Drawn extends AddonSource {
  comment: string;
  block: string | null;
  art: string | null;
}

const TEXT_BLOCKS = /^```text\n([\s\S]*?)\n```[ \t]*$/gm;
const COMMENTS = /^<!--\s*simplesaurus:addon\s[\s\S]*?-->/gm;

export function drawnIn(md: string): Drawn[] {
  const blocks = [...md.matchAll(TEXT_BLOCKS)].map((m) => ({ whole: m[0], art: m[1]!, claimed: false }));
  return [...md.matchAll(COMMENTS)].flatMap((m) => {
    const src = parseAddonComment(m[0]);
    if (!src) return [];
    const b = blocks.find((x) => !x.claimed && hash(x.art) === src.hash);
    if (b) b.claimed = true;
    return [{ ...src, comment: m[0], block: b?.whole ?? null, art: b?.art ?? null }];
  });
}

/** The ```<language> blocks written as source, for `languages`. */
export function sourceBlocksIn(md: string, languages: readonly string[]): { whole: string; language: string; source: string }[] {
  if (!languages.length) return [];
  const re = /^```([a-z][a-z0-9-]*)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  return [...md.matchAll(re)].filter((m) => languages.includes(m[1]!)).map((m) => ({ whole: m[0], language: m[1]!, source: m[2]!.replace(/\n$/, "") }));
}

/** `md` with each block written as source drawn into the file's form:
 *  `draw` gives its text drawing (null: leave it, it can't be drawn). */
export async function drawSourceBlocks(md: string, languages: readonly string[], draw: (language: string, source: string) => Promise<string | null>): Promise<{ md: string; drawn: number }> {
  let out = md;
  const comments: string[] = [];
  let drawn = 0;
  for (const b of sourceBlocksIn(md, languages)) {
    const art = await draw(b.language, b.source);
    if (art === null) continue;
    out = out.replace(b.whole, "```text\n" + art + "\n```");
    comments.push(makeAddonComment(b.language, art, b.source));
    drawn++;
  }
  if (comments.length) out = out.replace(/\n*$/, "\n\n" + comments.join("\n\n") + "\n");
  return { md: out, drawn };
}

/** `md` with the drawn block `d` given a new source and drawing. */
export function redrawn(md: string, d: Drawn, art: string, source: string): string {
  let out = md.replace(d.comment, makeAddonComment(d.language, art, source));
  if (d.block) out = out.replace(d.block, "```text\n" + art + "\n```");
  return out;
}
