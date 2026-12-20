// The interface's fonts (Settings → General → Interface font). Each is
// drawn at a scale (`size-adjust`) at which the interface's words take no
// more room than they do in Inter, which everything is laid out for: so a
// label that fits in Inter fits in all of them. scripts/ui-font-check.mjs
// measures it. The @font-face rules are in ui-fonts.css, written from this
// list by scripts/ui-fonts.mjs, which uses only types Node can strip here.

export interface UiFont {
  id: string;
  /** As Settings names it. */
  name: string;
  /** Its size beside Inter's, in percent. */
  scale: number;
  /** Where its files are: a @fontsource-variable package, or a file kept
   *  here with its licence. Plex and Source are reserved font names, which
   *  a changed copy may not use, and Fontsource's copies are cut into
   *  parts: so those two are their makers' own files, unchanged. */
  from: { fontsource: string } | { file: string; weights: string } | null;
}

export const UI_FONTS = [
  { id: "inter", name: "Inter", scale: 100, from: null },
  { id: "onest", name: "Onest", scale: 98.2, from: { fontsource: "onest" } },
  { id: "roboto", name: "Roboto", scale: 103.2, from: { fontsource: "roboto" } },
  { id: "figtree", name: "Figtree", scale: 99.5, from: { fontsource: "figtree" } },
  { id: "plex", name: "IBM Plex Sans", scale: 99.3, from: { file: "ibm-plex-sans/IBMPlexSansVar-Roman.woff2", weights: "100 700" } },
  { id: "source", name: "Source Sans 3", scale: 104, from: { file: "source-sans-3/SourceSans3VF-Upright.ttf.woff2", weights: "200 900" } },
  { id: "atkinson", name: "Atkinson Hyperlegible Next", scale: 99.8, from: { fontsource: "atkinson-hyperlegible-next" } },
  { id: "arimo", name: "Arimo", scale: 96.6, from: { fontsource: "arimo" } },
] as const satisfies readonly UiFont[];

export type UiFontId = (typeof UI_FONTS)[number]["id"];

/** A saved choice, or Inter when it isn't one of the fonts. */
export const uiFont = (value: unknown): UiFontId => UI_FONTS.find((f) => f.id === value)?.id ?? "inter";

/** The name ui-fonts.css gives a font. */
export const uiFontFamily = (id: UiFontId): string => (id === "inter" ? "Inter Variable" : `UI ${UI_FONTS.find((f) => f.id === id)!.name}`);

/** The font's files loaded, in the weights the interface uses. */
export const loadUiFont = (id: UiFontId): Promise<unknown> => Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 1em "${uiFontFamily(id)}"`)));

let newest = 0;
/** Draw the interface in a font once its files are in, so it never shows
 *  in another meanwhile (of two choices close together, the newer wins).
 *  Says whether the font changed. */
export async function applyUiFont(id: UiFontId): Promise<boolean> {
  const mine = ++newest;
  const root = document.documentElement;
  if ((root.dataset.uiFont ?? "inter") === id) return false;
  // (No document.fonts: the tests' page.)
  if (document.fonts) await loadUiFont(id).catch(() => {});
  if (mine !== newest) return false;
  root.dataset.uiFont = id;
  return true;
}
