// Species names, for the packs whose writing uses them (Biology, Medicine):
// Latin and in pairs, a genus and an epithet (Saccharomyces cerevisiae,
// Streptococcus pneumoniae), the genus often cut to its letter (E. coli).
import { wordAfter, wordBefore, type Allow } from "../word-packs";

/** Endings a species' second name (its epithet) has: Latin and Greek
 *  adjectives and genitives (coli, sapiens, melanogaster, elegans,
 *  thaliana, aureus, cerevisiae, tuberculosis, pneumoniae). */
const EPITHET = /^\p{Ll}{3,}(?:a|ae|i|ii|us|um|is|es|ens|ans|ensis|oides|ica|icum|icus|ata|atus|atum|ana|anus|anum|ina|inus|osa|osus|alis|ale|ster|iae|orum|arum|ix|ax|ex|or|on)$/u;

/** A genus: its first letter and a full stop (E.), or a capitalised word
 *  of five letters or more with a Latin ending (Escherichia, Streptococcus,
 *  Mycobacterium, Arabidopsis, Pseudomonas, Saccharomyces, Helicobacter,
 *  Vibrio). Not any capitalised word: "This pnuemonia" stays a typo. */
const GENUS = /^(?:\p{Lu}\.|\p{Lu}\p{Ll}{4,}(?:a|us|um|is|onas|yces|bacter|io))$/u;

/** Words that start sentences and end like a genus. */
const NOT_GENUS = new Set("Also Data Extra Media Criteria Bacteria Formula Agenda Thus Plus Bonus Status Basis Analysis Diagnosis Prognosis Thesis Hypothesis Synthesis Emphasis Crisis Genus Virus Focus Census Corpus Campus Minimum Maximum Medium Optimum Forum Album Museum Premium Spectrum Video Radio Ratio Audio Portfolio Scenario Studio Previous Various Numerous Serious Obvious Famous Anonymous Enormous Continuous Previously Whereas".split(" "));

const isGenus = (w: string) => GENUS.test(w) && !NOT_GENUS.has(w);

export const speciesNames: Allow[] = [
  // An abbreviated genus: the "E." of "E. coli".
  (text, start, end) => {
    const word = text.slice(start, end);
    return /^\p{Lu}\.$/u.test(word) && EPITHET.test(wordAfter(text, end) ?? "");
  },
  // A genus, then its epithet: either of the pair.
  (text, start, end) => {
    const word = text.slice(start, end);
    if (/^\p{Lu}/u.test(word)) return isGenus(word) && EPITHET.test(wordAfter(text, end) ?? "");
    const genus = wordBefore(text, start);
    return !!genus && isGenus(genus) && EPITHET.test(word);
  },
];
