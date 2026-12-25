// What a word is, for counting: one rule for the app's word count
// (word-count.ts) and the command's (`outline`, `write`). No imports, so
// the command can use it.

/** A word: letters or digits, with inner apostrophes, hyphens and points
 *  ("don't", "well-known", "e.g"), in any script. Box-drawing and
 *  punctuation aren't words. */
const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;

/** A document without what is in its drawings made by hand (diagrams/ink.ts):
 *  dots, and the pen's places as numbers. Nothing of it is words, to be
 *  counted or found. Each of its lines is left, empty. */
export const withoutInk = (md: string) => md.replace(/^([ \t]*)(`{3,}|~{3,})[ \t]*drawing[ \t]*$[\s\S]*?(?:^[ \t]*\2[ \t]*$|(?![\s\S]))/gm, (block) => block.replace(/[^\n]+/g, ""));

export const wordsIn = (s: string) => s.match(WORD)?.length ?? 0;
