// The documents' fonts (Settings → Appearance → Document font): the font a
// document is written in on this computer. An export sets its own fonts
// (export-fonts.ts), so a choice here changes no file. Each is drawn at a
// size whose small letters stand about as tall as Arimo's at 15px, so a
// page holds about as much text in any of them. The @font-face rules are
// in doc-fonts.css, written from this list by scripts/ui-fonts.mjs, so this
// file imports nothing (Node strips its types and runs it there).
//
// Unlike the interface's fonts (ui-fonts.ts), they are drawn at their own
// widths, and with their italics where the font has them. Onest, IBM Plex
// Sans and Source Sans 3 come without italics here: the browser slants
// their upright letters.

export interface DocFont {
  id: string;
  /** As Settings names it. */
  name: string;
  /** Settings lists the sans fonts, then the serif ones; and the generic
   *  family stands in for characters a font hasn't got. */
  kind: "sans" | "serif";
  /** Its text size at Text size → Default, in px. */
  size: number;
  /** Where its files are:
   *  - `family`: a family main.ts already loads;
   *  - `fontsource`: a @fontsource-variable package (with its italics if
   *    it has them);
   *  - `file`: a variable font kept in src/fonts with its licence;
   *  - `static`: a @fontsource package's 400 and 700, upright and italic;
   *  - `kept`: a font's files kept in src/fonts, face by face. */
  from:
    | { family: string }
    | { fontsource: string }
    | { file: string; weights: string }
    | { static: string }
    | { kept: readonly { file: string; style: "normal" | "italic"; weight: number }[] };
}

export const DOC_FONTS = [
  { id: "arimo", name: "Arimo", kind: "sans", size: 15, from: { family: "Arimo Variable" } },
  { id: "inter", name: "Inter", kind: "sans", size: 15, from: { fontsource: "inter" } },
  { id: "onest", name: "Onest", kind: "sans", size: 15.5, from: { fontsource: "onest" } },
  { id: "roboto", name: "Roboto", kind: "sans", size: 15, from: { fontsource: "roboto" } },
  { id: "figtree", name: "Figtree", kind: "sans", size: 16, from: { fontsource: "figtree" } },
  { id: "plex", name: "IBM Plex Sans", kind: "sans", size: 15.5, from: { file: "ibm-plex-sans/IBMPlexSansVar-Roman.woff2", weights: "100 700" } },
  { id: "source-sans", name: "Source Sans 3", kind: "sans", size: 16.5, from: { file: "source-sans-3/SourceSans3VF-Upright.ttf.woff2", weights: "200 900" } },
  { id: "atkinson", name: "Atkinson Hyperlegible Next", kind: "sans", size: 16, from: { fontsource: "atkinson-hyperlegible-next" } },
  { id: "carlito", name: "Carlito", kind: "sans", size: 17, from: { static: "carlito" } },
  { id: "source-serif", name: "Source Serif 4", kind: "serif", size: 16, from: { family: "Source Serif 4 Variable" } },
  { id: "tinos", name: "Tinos", kind: "serif", size: 17.5, from: { static: "tinos" } },
  {
    id: "latin-modern",
    name: "Latin Modern Roman",
    kind: "serif",
    size: 19,
    from: {
      kept: [
        { file: "latin-modern/lmroman10-regular.otf", style: "normal", weight: 400 },
        { file: "latin-modern/lmroman10-italic.otf", style: "italic", weight: 400 },
        { file: "latin-modern/lmroman10-bold.otf", style: "normal", weight: 700 },
        { file: "latin-modern/lmroman10-bolditalic.otf", style: "italic", weight: 700 },
      ],
    },
  },
] as const satisfies readonly DocFont[];

export type DocFontId = (typeof DOC_FONTS)[number]["id"];

/** A saved choice, or Arimo when it isn't one of the fonts. Before there
 *  was a list, the choice was "sans" (Arimo) or "serif" (Source Serif 4). */
export function docFont(value: unknown): DocFontId {
  if (value === "serif") return "source-serif";
  return DOC_FONTS.find((f) => f.id === value)?.id ?? "arimo";
}

/** The name the stylesheets give a font. */
export function docFontFamily(id: DocFontId): string {
  const f: DocFont = DOC_FONTS.find((x) => x.id === id)!;
  return "family" in f.from ? f.from.family : `Doc ${f.name}`;
}

/** The font's files loaded, in the faces a document mostly uses. */
export const loadDocFont = (id: DocFontId): Promise<unknown> =>
  Promise.all(["400", "700", "italic 400"].map((face) => document.fonts.load(`${face} 1em "${docFontFamily(id)}"`)));
