# English medical terms

`words.txt` is the Medicine word pack's large list (src/word-packs/medicine.ts):
drug names (trade and generic), anatomical, dermatological, surgical and
internal medicine terms.

It comes from the List of English Medical Terms by Aristotelis P.
(Glutanimate), https://github.com/Glutanimate/wordlist-medicalterms-en, as
published in the npm package @cspell/dict-medicalterms 4.1.9. That list
merges and corrects two earlier ones:

- OpenMedSpel by R. Robinson of e-MedTools (version 2.0.0, 2014-01-21)
- MTH-Med-Spel-Chek by Rajasekharan N. (2014-04-02)

(c) 2014-2017 Aristotelis P.; (c) 2007-2014 R. Robinson; (c) 2009-2014
Rajasekharan N. Licensed under the GNU General Public License version 3
(LICENSE here), as Simplesaurus is.

Changed for Simplesaurus:

- Only single words are kept (no spaces, digits or commas), of four letters
  or more.
- Words Harper already knows in British or American English are left out,
  as they add nothing.
- Words one slip (a letter left out, added, changed or swapped) from one of
  the 20,000 commonest English words are left out. The original list has
  some mistakes ("discase", "aurgery", "kidner"), and a slip of a common
  word is far likelier to be a typo than a rare term; a few real terms
  (dyad, ricin) go with them.
