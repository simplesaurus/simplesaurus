// The text settings an assignment asks for ("12 pt Times New Roman,
// double-spaced, 2.54 cm margins"), for the PDF, Word and HTML exports.
// Each one left unset keeps what the style (or Word's default) has.
//
// No browser-only API here: the Word export (word.ts) uses this in the
// command-line tool too.

export type FontId = "times" | "arial" | "calibri" | "cambria" | "georgia" | "aptos";

export interface TextFont {
  id: FontId;
  /** The font's name, as a teacher would ask for it and as Word is told. */
  name: string;
  /** For PDF and HTML: the font, then fonts with the same letter widths
   *  (made to stand in for it where it isn't installed), then a generic
   *  family. */
  stack: string;
  generic: "serif" | "sans-serif";
}

export const TEXT_FONTS: TextFont[] = [
  { id: "times", name: "Times New Roman", stack: `"Times New Roman", "Liberation Serif", Tinos, "TeX Gyre Termes", serif`, generic: "serif" },
  { id: "arial", name: "Arial", stack: `Arial, "Liberation Sans", Arimo, sans-serif`, generic: "sans-serif" },
  { id: "calibri", name: "Calibri", stack: `Calibri, Carlito, sans-serif`, generic: "sans-serif" },
  { id: "cambria", name: "Cambria", stack: `Cambria, Caladea, serif`, generic: "serif" },
  { id: "georgia", name: "Georgia", stack: `Georgia, Gelasio, serif`, generic: "serif" },
  // Word's own font since 2023. It comes with Microsoft 365 and may not be
  // passed on, so where it is missing the page is set in Carlito.
  { id: "aptos", name: "Aptos", stack: `Aptos, Carlito, Calibri, sans-serif`, generic: "sans-serif" },
];

/** Body text sizes in points: Word's own list and the half sizes between
 *  that style guides ask for. A Word file holds sizes in half points, so
 *  each one here is exact there. */
export const TEXT_SIZES = [8, 9, 10, 10.5, 11, 11.5, 12, 13, 14, 16, 18];

/** Line spacing as Word counts it: 1 single, 2 double. */
export const LINE_SPACINGS: { value: number; name: string }[] = [
  { value: 1, name: "Single" },
  { value: 1.15, name: "1.15" },
  { value: 1.5, name: "1.5 lines" },
  { value: 2, name: "Double" },
];

/** Margins in millimetres, the same on every side, narrowest first: round
 *  centimetres, and the inches Word offers (Narrow ½, Normal 1, Wide 2). */
export const MARGINS: { value: number; name: string }[] = [
  { value: 10, name: "1 cm" },
  { value: 12.7, name: "½ inch (1.27 cm)" },
  { value: 15, name: "1.5 cm" },
  { value: 19.05, name: "¾ inch (1.91 cm)" },
  { value: 20, name: "2 cm" },
  { value: 25, name: "2.5 cm" },
  { value: 25.4, name: "1 inch (2.54 cm)" },
  { value: 30, name: "3 cm" },
  { value: 31.75, name: "1¼ inch (3.18 cm)" },
  { value: 40, name: "4 cm" },
  { value: 50.8, name: "2 inches (5.08 cm)" },
];

export interface TextSettings {
  font?: FontId;
  /** Body text, in points. */
  size?: number;
  /** Line spacing (1 single, 2 double). */
  spacing?: number;
  /** Every margin, in millimetres. */
  margin?: number;
}

export const fontById = (id: FontId | undefined) => TEXT_FONTS.find((f) => f.id === id);

/** Word's single line is the font's own line: about 1.15 of its size for
 *  these fonts (Times New Roman 1.15, Arial 1.15, Calibri 1.22). */
const WORD_LINE = 1.15;

/** A CSS line height from Word's line spacing, so double spacing is as
 *  tall on the page as in Word. */
export const cssLeading = (spacing: number) => +(WORD_LINE * spacing).toFixed(3);

/** Word's line spacing from a CSS line height. */
export const wordSpacing = (leading: number) => +(leading / WORD_LINE).toFixed(2);

/** "double-spaced", "1.5 line spacing". */
export function spacingText(spacing: number): string {
  if (spacing === 1) return "single-spaced";
  if (spacing === 2) return "double-spaced";
  return `${spacing} line spacing`;
}

/** "2.54 cm margins" or "margins of 2.2 to 2.5 cm", from millimetres. */
export function marginsText(margins: number[]): string {
  const cm = (mm: number) => `${+(mm / 10).toFixed(2)}`;
  const lo = Math.min(...margins);
  const hi = Math.max(...margins);
  if (lo === hi) return `${MARGINS.find((m) => m.value === lo)?.name ?? `${cm(lo)} cm`} margins`;
  return `margins of ${cm(lo)} to ${cm(hi)} cm`;
}
