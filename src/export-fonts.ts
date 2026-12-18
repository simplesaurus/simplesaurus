// The fonts an exported page carries with it, so it looks the same on
// every computer: without them the page is set in whatever the reader's
// computer has for "Inter" or "Arial" (on a computer with neither, four of
// six styles came out in the same stand-in font).
//
// They are static files (one weight each), not the variable fonts the
// editor uses (main.ts): a browser printing a variable font to PDF writes
// its letters as drawings, not as a font, and words lost their spaces.
//
// A family's files are split by script (Latin, Latin Extended, Greek,
// Cyrillic, …; the box-drawing characters of the code font are a part of
// their own). A page gets only the parts its text has characters in, so a
// page in English carries about 25 kB for each of four faces.
//
// (A font with no package is kept in the app instead: KEPT.)
//
// To add a family: install its @fontsource package, add its folder to the
// two lists of files below and a row to EXPORT_FAMILIES, and name it in a
// font list (print.ts, text-settings.ts). Loaded when the Export window
// first needs them, never at launch.

/** The families, by the name a font list calls them, and each one's folder
 *  in @fontsource. */
export const EXPORT_FAMILIES = {
  Inter: "inter",
  Arimo: "arimo",
  Tinos: "tinos",
  "Source Serif 4": "source-serif-4",
  "Cascadia Mono": "cascadia-mono",
  // Calibri's widths; the nearest free font to Aptos, Word's own.
  Carlito: "carlito",
} as const;

/** Families whose files are kept in the app (src/fonts), for fonts with no
 *  @fontsource package: each face's file. Latin Modern is Computer Modern,
 *  the font of a LaTeX document, as its makers publish it (the GUST Font
 *  License, beside the files; they are carried as they come, unchanged). */
const KEPT = {
  "Latin Modern Roman": [
    { style: "normal", weight: "400", file: () => import("./fonts/latin-modern/lmroman10-regular.otf?url") },
    { style: "italic", weight: "400", file: () => import("./fonts/latin-modern/lmroman10-italic.otf?url") },
    { style: "normal", weight: "700", file: () => import("./fonts/latin-modern/lmroman10-bold.otf?url") },
    { style: "italic", weight: "700", file: () => import("./fonts/latin-modern/lmroman10-bolditalic.otf?url") },
  ],
  "Latin Modern Mono": [{ style: "normal", weight: "400", file: () => import("./fonts/latin-modern/lmmono10-regular.otf?url") }],
} as const;

export type ExportFamily = keyof typeof EXPORT_FAMILIES | keyof typeof KEPT;

const isKept = (f: ExportFamily): f is keyof typeof KEPT => f in KEPT;

/** The code font: only its upright regular face is carried. */
export const EXPORT_MONO: ExportFamily = "Cascadia Mono";

// Each face's parts and the characters each holds (the packages' own
// stylesheets, as text), and where the app keeps each file.
const sheets = import.meta.glob<string>("/node_modules/@fontsource/{inter,arimo,tinos,source-serif-4,cascadia-mono,carlito}/{400,400-italic,700,700-italic}.css", { query: "?raw", import: "default" });
const files = import.meta.glob<string>("/node_modules/@fontsource/{inter,arimo,tinos,source-serif-4,cascadia-mono,carlito}/files/*-{400,700}-{normal,italic}.woff2", { query: "?url", import: "default" });

/** One part of one face: a file and the characters it holds. */
export interface FacePart {
  family: string;
  style: string;
  weight: string;
  /** The file's name ("inter-latin-400-normal.woff2"). */
  file: string;
  /** Inclusive ranges of characters; none: every character. */
  ranges: [number, number][];
}

/** The parts a font package's stylesheet declares. */
export function faceParts(css: string): FacePart[] {
  const out: FacePart[] = [];
  for (const [, block] of css.matchAll(/@font-face\s*\{([^}]*)\}/g)) {
    const get = (name: string) => new RegExp(`${name}:\\s*([^;]+)`).exec(block ?? "")?.[1]?.trim() ?? "";
    const file = /url\(\.\/files\/([^)]+\.woff2)\)/.exec(block ?? "")?.[1];
    if (!file) continue;
    const ranges = get("unicode-range").split(",").flatMap((r): [number, number][] => {
      const m = /U\+([0-9A-F]+)(?:-([0-9A-F]+))?/i.exec(r);
      const from = m?.[1];
      return from ? [[parseInt(from, 16), parseInt(m[2] ?? from, 16)]] : [];
    });
    out.push({ family: get("font-family").replace(/^['"]|['"]$/g, ""), style: get("font-style"), weight: get("font-weight"), file, ranges });
  }
  return out;
}

/** Whether `text` has a character this part holds, other than those every
 *  part of a Latin font repeats (spaces, marks that combine). */
export function partNeeded(part: FacePart, chars: ReadonlySet<number>): boolean {
  if (!part.ranges.length) return true;
  for (const c of chars) if (c > 0x20 && !(c >= 0x300 && c <= 0x36f) && !(c >= 0x2000 && c <= 0x200f) && part.ranges.some(([a, b]) => c >= a && c <= b)) return true;
  return false;
}

/** The families a font list names, in its order ("Arial, Arimo, sans-serif": Arimo). */
export function familiesIn(stack: string): ExportFamily[] {
  const names = stack.split(",").map((s) => s.trim().replace(/^['"]|['"]$/g, ""));
  return names.filter((n): n is ExportFamily => n in EXPORT_FAMILIES || n in KEPT);
}

const asData = new Map<string, Promise<string>>();
/** A font file as a data address. */
function dataOf(url: string, type = "font/woff2"): Promise<string> {
  let p = asData.get(url);
  if (!p) {
    p = (async () => {
      if (url.startsWith("data:")) return url;
      const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return `data:${type};base64,${btoa(bin)}`;
    })();
    asData.set(url, p);
  }
  return p;
}

/** `@font-face` rules for `families`, their files written in as data, for
 *  a page whose text is `text`: only the parts it has characters in. A
 *  family whose files can't be read is left out (the page then uses the
 *  next font in its list, as before). */
export async function exportFontsCss(families: readonly ExportFamily[], text: string): Promise<string> {
  const chars = new Set<number>();
  for (const ch of text) chars.add(ch.codePointAt(0)!);
  const rules = await Promise.all(
    [...new Set(families)].map(async (family) => {
      if (isKept(family)) {
        try {
          return await Promise.all(KEPT[family].map(async (f) => `@font-face { font-family: "${family}"; font-style: ${f.style}; font-weight: ${f.weight}; src: url(${await dataOf((await f.file()).default, "font/otf")}) format("opentype"); }`));
        } catch {
          return [];
        }
      }
      const folder = `/node_modules/@fontsource/${EXPORT_FAMILIES[family]}`;
      const faces = family === EXPORT_MONO ? ["400"] : ["400", "400-italic", "700", "700-italic"];
      try {
        const parts = (await Promise.all(faces.map(async (f) => faceParts((await sheets[`${folder}/${f}.css`]?.()) ?? "")))).flat().filter((p) => partNeeded(p, chars));
        return await Promise.all(
          parts.map(async (p) => {
            const url = await files[`${folder}/files/${p.file}`]?.();
            if (!url) return "";
            const range = p.ranges.length ? ` unicode-range: ${p.ranges.map(([a, b]) => (a === b ? `U+${a.toString(16)}` : `U+${a.toString(16)}-${b.toString(16)}`)).join(",")};` : "";
            return `@font-face { font-family: "${p.family}"; font-style: ${p.style}; font-weight: ${p.weight}; src: url(${await dataOf(url)}) format("woff2");${range} }`;
          }),
        );
      } catch {
        return [];
      }
    }),
  );
  return rules.flat().filter(Boolean).join("\n");
}
