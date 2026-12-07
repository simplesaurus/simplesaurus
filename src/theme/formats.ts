// The kinds of colour scheme file Simplesaurus reads. Each is a reader
// from the file's text to a palette (palette.ts). To read another kind:
// write its reader and add it here.

import { readBase16 } from "./base16";
import { readVsCode } from "./vscode";
import type { Palette } from "./palette";

export interface ThemeFormat {
  id: string;
  /** For people: "Base16". */
  name: string;
  /** File extensions it comes in, for the file chooser. */
  extensions: string[];
  /** The file as a palette; throws with a message for the person if it isn't one. */
  read(text: string): Palette;
}

export const THEME_FORMATS: ThemeFormat[] = [
  { id: "base16", name: "Base16", extensions: [".yaml", ".yml"], read: readBase16 },
  { id: "vscode", name: "VS Code", extensions: [".json", ".jsonc"], read: readVsCode },
];

/** A scheme as it is kept in the settings: the file itself, so a better
 *  reader later reads it better. */
export interface StoredScheme {
  name: string;
  format: string;
  source: string;
}

/** A chosen file as a scheme to keep. Throws with the reason if no format reads it. */
export function schemeFromFile(text: string, fileName: string): StoredScheme {
  const ext = /\.[^.]+$/.exec(fileName)?.[0].toLowerCase() ?? "";
  const tries = [...THEME_FORMATS.filter((f) => f.extensions.includes(ext)), ...THEME_FORMATS.filter((f) => !f.extensions.includes(ext))];
  let why: unknown = new Error("No colour scheme formats are known.");
  for (const [i, f] of tries.entries()) {
    try {
      return { name: f.read(text).name, format: f.id, source: text };
    } catch (e) {
      if (i === 0) why = e;
    }
  }
  throw why;
}

const read = new Map<string, Palette | null>();
/** A kept scheme's palette; null if it can no longer be read. */
export function paletteOf(s: StoredScheme): Palette | null {
  const key = `${s.format}\n${s.source}`;
  if (!read.has(key)) {
    let p: Palette | null = null;
    try {
      p = THEME_FORMATS.find((f) => f.id === s.format)?.read(s.source) ?? null;
    } catch {
      /* a scheme from a newer version, or changed by hand */
    }
    read.set(key, p && { ...p, name: s.name });
  }
  return read.get(key)!;
}
