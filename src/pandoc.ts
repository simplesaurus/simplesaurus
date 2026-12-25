// Pandoc, when it is on this computer: more kinds of file for Import and
// Export (src-tauri/src/pandoc.rs finds and runs it). Without it, nothing
// is different but a line in Settings → Import & export saying what it
// would add.

import { invoke } from "@tauri-apps/api/core";
import { isNote } from "./citestyle";
import { readInk } from "./diagrams/ink";
import { inkPng } from "./diagrams/ink-png";
import { chartsIn, drawingsOnly } from "./diagrams/chart-file";
import { mapProse } from "./format/prose";
import { withoutFrontMatter } from "./format/meta";

export interface PandocStatus {
  /** Its version, when it is installed. */
  version: string | null;
  /** Installed, but too old to be run safely. */
  tooOld: boolean;
  /** The kinds of file it lets Import read, by extension. */
  imports: string[];
  /** The formats it lets Export write (EXPORTS' ids). */
  exports: string[];
}

const NONE: PandocStatus = { version: null, tooOld: false, imports: [], exports: [] };
let last: PandocStatus = NONE;

/** What was last known of Pandoc here (nothing, until it is looked for). */
export const pandocNow = (): PandocStatus => last;

/** Look for Pandoc. `again`: afresh, as when it may just have been installed. */
export async function lookForPandoc(again = false): Promise<PandocStatus> {
  try {
    last = (await invoke<PandocStatus | null>("pandoc_status", { again })) ?? NONE;
  } catch {
    // A guest in a browser: there is no app here to run it.
    last = NONE;
  }
  return last;
}

/** Where to get it: its own page of installers for every system. */
export const PANDOC_PAGE = "https://pandoc.org/installing.html";

/** What Pandoc can export to. `embeds`: the file holds its images. */
export const PANDOC_EXPORTS: { id: string; name: string; embeds: boolean }[] = [
  { id: "epub", name: "EPUB (e-book)", embeds: true },
  { id: "odt", name: "OpenDocument (.odt)", embeds: true },
  { id: "rtf", name: "Rich text (.rtf)", embeds: true },
  { id: "latex", name: "LaTeX (.tex)", embeds: false },
  { id: "typst", name: "Typst (.typ)", embeds: false },
  { id: "rst", name: "reStructuredText (.rst)", embeds: false },
  { id: "org", name: "Org (.org)", embeds: false },
  { id: "asciidoc", name: "AsciiDoc (.adoc)", embeds: false },
  { id: "mediawiki", name: "MediaWiki (.wiki)", embeds: false },
];

const IMAGE = /!\[([^\][]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** Clean Markdown, its citations written out, made ready for Pandoc to
 *  turn into another kind of file: without front matter; in an author-date
 *  style (`authorDate`), its sources a References section at the end and
 *  not footnotes, as the text already names them; and its images, where
 *  the file holds them (`embeds`), as the data in `images`, with drawings
 *  made by hand as pictures (elsewhere, as characters). No other image
 *  is left for Pandoc to go and read: it becomes a link, or its words. */
export function forPandoc(md: string, o: { authorDate: boolean; embeds: boolean; images: Map<string, string> | null }): string {
  let out = withoutFrontMatter(md);
  if (o.authorDate) {
    const sources = new Map<string, string>();
    out = mapLines(out, (line) => {
      const m = /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line);
      if (!m?.[2]?.trim() || isNote(m[2])) return line;
      sources.set(m[1]!, m[2]);
      return null;
    });
    if (sources.size) {
      out = mapProse(out, (t) => t.replace(/\[\^([^\]\s]+)\](?!:)/g, (mark, key: string) => (sources.has(key) ? "" : mark)));
      const list = [...sources.values()].sort((a, b) => a.replace(/^\*/, "").localeCompare(b.replace(/^\*/, "")));
      // Before the notes that are left: they go to the foot by themselves.
      out = `${out.trimEnd()}\n\n## References\n\n${list.join("\n\n")}\n`;
    }
  }
  if (o.embeds)
    out = mapProse(out, (t) =>
      t
        .replace(IMAGE, (all, alt: string, src: string) => {
          if (src.startsWith("data:image/")) return all;
          const data = o.images?.get(src);
          if (data) return `![${alt}](${data})`;
          return /^https?:\/\//.test(src) ? `[${alt || "Image"}](${src})` : `(Image: ${alt || src})`;
        })
        .replace(/!(?=\[)(?!\[[^\][]*\]\(data:image\/)/g, ""),
    );
  out = o.embeds ? drawnByHand(out) : drawingsOnly(out);
  // (A line of dashes first in the text would start new front matter.)
  return out.replace(/^\s*---/, "***");
}

/** Drawings made by hand (their strokes, in a code block) as pictures. */
function drawnByHand(md: string): string {
  let out = md;
  for (const c of chartsIn(md).reverse()) {
    if (c.kind !== "drawing" || !c.sourced) continue;
    const { name, lines } = readInk(c.source);
    let bytes = "";
    for (const b of inkPng(c.source)) bytes += String.fromCharCode(b);
    const words = (name || (lines ? "Handwriting" : "Drawing")).replace(/[[\]\\]/g, "");
    out = `${out.slice(0, c.start)}![${words}](data:image/png;base64,${btoa(bytes)})${out.slice(c.end)}`;
  }
  return out;
}

/** `md` with each line outside a code block changed, or (null) taken out. */
function mapLines(md: string, change: (line: string) => string | null): string {
  let fence: string | null = null;
  const out: string[] = [];
  for (const line of md.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    const code = fence !== null || mark !== null;
    if (mark && fence === null) fence = mark[1]!;
    else if (mark && fence !== null && mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = null;
    const kept = code ? line : change(line);
    if (kept !== null) out.push(kept);
  }
  return out.join("\n");
}
