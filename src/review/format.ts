// The file format of suggestions and notes, with no editor code: shared by
// the app and the `simplesaurus` command. (See model.ts for the format.)

export const ZWSP = "\u200b";
export const NARRATIVE_MARKER = "<!--cite: narrative-->";

// ------------------------------------------------------------ encoding

/** Make text safe inside an inline HTML comment on every parser. */
export function enc(s: string): string {
  return s
    .replace(/&(?=#45;)/g, "&amp;")
    .replace(/--/g, "-&#45;")
    .replace(/-$/, "&#45;")
    .replace(/\n+/g, " ");
}
export function dec(s: string): string {
  return s.replace(/&#45;/g, "-").replace(/&amp;(?=#45;)/g, "&");
}

export const RE_ADD = /^<!--add: ?([\s\S]*?)-->$/;
export const RE_NOTE = /^<!--note: ?([\s\S]*?)-->$/;
export const RE_ANY = /<!--(add:|del-->|\/del-->|note:|\/note-->|cite: narrative-->|fig:)/;

/** Remove all review markup, leaving the document as it was before any
 *  suggestion: for "Copy as Markdown" and other exports. */
export function stripReview(md: string): string {
  return md
    .replace(new RegExp(`${ZWSP}(?=<!--(?:add:|del-->|/del-->|note:|/note-->))`, "g"), "")
    .replace(/<!--add:[\s\S]*?-->/g, "")
    .replace(/<!--\/?del-->/g, "")
    .replace(/<!--note:[\s\S]*?-->/g, "")
    .replace(/<!--\/note-->/g, "")
    .replace(/<!--cite: narrative-->/g, "");
}

