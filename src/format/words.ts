// What a word is, for counting: one rule for the app's word count
// (word-count.ts) and the command's (`outline`, `write`). No imports, so
// the command can use it.

/** A word: letters or digits, with inner apostrophes, hyphens and points
 *  ("don't", "well-known", "e.g"), in any script. Box-drawing and
 *  punctuation aren't words. */
const WORD = /[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu;

export const wordsIn = (s: string) => s.match(WORD)?.length ?? 0;
