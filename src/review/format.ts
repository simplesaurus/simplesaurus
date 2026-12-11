// The file format of suggestions and notes, with no editor code: shared by
// the app and the `simplesaurus` command. (See model.ts for the format.)

import { stripReviewQuotes } from "./file-form";

export const ZWSP = "\u200b";
/** Before each marker inside a code block (U+2060, which shows as
 *  nothing). There a "<!--del-->" may be the code's own text, in a document
 *  about HTML or about this format, so only a marker with this before it is
 *  one of ours. It is in the inline form alone: files have the quotes of
 *  file-form.ts after the code block, and the code as it was. */
export const WJ = "\u2060";
export const NARRATIVE_MARKER = "<!--cite: narrative-->";

// ------------------------------------------------------------ encoding

/** Make text safe inside an inline HTML comment on every parser. A "&"
 *  that `dec` would read as the start of an escape ("&#45;", "&amp;") is
 *  escaped itself, so whatever was typed comes back as it was. */
export function enc(s: string, lines = false): string {
  const out = s
    .replace(/&(?=#45;|#10;|amp;)/g, "&amp;")
    .replace(/--/g, "-&#45;")
    .replace(/-$/, "&#45;");
  // Text added to code keeps its lines ("&#10;"); elsewhere a line break
  // is a space, as it is to a Markdown reader.
  return lines ? out.replace(/\n/g, "&#10;") : out.replace(/\n+/g, " ");
}
/** `enc` undone, in one pass: what one escape gives back is never read as
 *  the start of another. */
export function dec(s: string): string {
  return s.replace(/&#45;|&#10;|&amp;(?=#45;|#10;|amp;)/g, (m) => (m === "&#45;" ? "-" : m === "&#10;" ? "\n" : "&"));
}

export const RE_ADD = /^<!--add: ?([\s\S]*?)-->$/;
export const RE_NOTE = /^<!--note: ?([\s\S]*?)-->$/;
export const RE_ANY = /<!--(add:|del-->|\/del-->|note:|\/note-->|cite: narrative-->|fig:)/;

/** Remove all review markup, leaving the document as it was before any
 *  suggestion: for "Copy as Markdown" and other exports. */
export function stripReview(md: string): string {
  // The file form's quotes (file-form.ts) too: the text above them is as it was.
  return stripReviewQuotes(md)
    .replace(new RegExp(`[${ZWSP}${WJ}](?=<!--(?:add:|del-->|/del-->|note:|/note-->))`, "g"), "")
    .replace(/<!--add:[\s\S]*?-->/g, "")
    .replace(/<!--\/?del-->/g, "")
    .replace(/<!--note:[\s\S]*?-->/g, "")
    .replace(/<!--\/note-->/g, "")
    .replace(/<!--cite: narrative-->/g, "");
}

