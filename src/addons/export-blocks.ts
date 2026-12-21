// Add-ons' blocks in exports: every export shows what a block draws, never
// its source. Each output asks for the form it can show:
//
//   svg    HTML and PDF     the drawing, written into the page
//   png    Word             the drawing as PNG (Word takes no SVG)
//   link   Markdown         a public address of the picture, for GitHub,
//                           GitLab and the like (the add-on's, if it has one)
//
// and a block that can't be shown that way is its text drawing, as a
// diagram is in Markdown (chart-file.ts drawingsOnly). The drawings are read
// once (readDrawings: the add-on's, asked for through `draw`), then placed
// (placeBlocks) as often as the export window redraws its preview. The window
// and the `simplesaurus` command both use it; no editor and no Node here.

import { hash } from "../diagrams/format";
import { addonBlocksIn } from "./file-form";
import type { RenderResult, RenderWant } from "./protocol";

export type BlockForm = "svg" | "png" | "link" | "text";

/** Each block's drawing, by blockKey. */
export type Drawings = Map<string, RenderResult>;

export type DrawBlock = (language: string, source: string, want: RenderWant[]) => Promise<RenderResult | null>;

/** A block's name among the export's images. */
export const blockKey = (language: string, source: string) => `addon-drawing-${hash(`${language}\n${source}`)}`;

/** Each add-on block's drawing in `md`, read once each. A block whose
 *  add-on can't draw it is left out (it is shown as text). */
export async function readDrawings(md: string, languages: readonly string[], draw: DrawBlock, want: RenderWant[] = ["link", "png"]): Promise<Drawings> {
  const out: Drawings = new Map();
  for (const b of addonBlocksIn(md, languages)) {
    const key = blockKey(b.language, b.source);
    if (out.has(key)) continue;
    const r = await draw(b.language, b.source, want).catch(() => null);
    if (r && !r.error) out.set(key, r);
  }
  return out;
}

/** Bytes as base64, in pieces (one call with millions of arguments fails). */
function base64(bytes: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** What a reader sees where there's no picture: the block's text drawing. */
function textForm(art: string | null, r: RenderResult | undefined, language: string, source: string): string {
  const text = (art ?? "").trim() || (r?.text ?? "").trim();
  // Nothing drawn as text: the source is the best there is.
  return text ? "```text\n" + text + "\n```" : "```" + language + "\n" + source + "\n```";
}

/** A link a page may show: https, nothing that would end the Markdown link. */
const safeLink = (l: string | undefined) => (l && /^https:\/\/[^\s()<>]+$/.test(l) ? l : null);

/** `md` with each add-on block as `form` shows it (falling back as each
 *  output can: svg to png to link, png to nothing else, then text), and the
 *  data of the pictures put in, by the address the Markdown gives them. */
export function placeBlocks(md: string, languages: readonly string[], drawings: Drawings, form: BlockForm): { md: string; images: Map<string, string> } {
  const images = new Map<string, string>();
  let out = md;
  for (const b of addonBlocksIn(md, languages)) {
    const key = blockKey(b.language, b.source);
    const r = drawings.get(key);
    const alt = ((b.art ?? "").trim() || (r?.text ?? "").trim() || b.language).split("\n")[0]!.replace(/[[\]\\]/g, "").trim();
    let picture: string | null = null;
    if (r && form !== "text") {
      if (form === "svg" && r.svg) {
        picture = `${key}.svg`;
        images.set(picture, `data:image/svg+xml;base64,${base64(new TextEncoder().encode(r.svg))}`);
      } else if ((form === "svg" || form === "png") && r.png) {
        picture = `${key}.png`;
        images.set(picture, `data:image/png;base64,${r.png}`);
      } else if (form !== "png") picture = safeLink(r.link);
    }
    const put = picture ? `![${alt}](${picture})` : textForm(b.art, r, b.language, b.source);
    out = out.replace(b.whole, () => put);
  }
  return { md: out, images };
}

/** The size a drawing is shown at, in pixels, from its SVG's width and
 *  height (or its viewBox): a PNG of it may be drawn larger, to print sharp. */
export function pictureSize(r: RenderResult | undefined): { width: number; height: number } | null {
  const tag = r?.svg ? /<svg\b[^>]*>/.exec(r.svg)?.[0] : null;
  if (!tag) return null;
  const attr = (n: string) => Number.parseFloat(new RegExp(`\\s${n}="([\\d.]+)(px)?"`).exec(tag)?.[1] ?? "");
  let width = attr("width");
  let height = attr("height");
  if (!(width > 0 && height > 0)) {
    const box = /viewBox="[\d.-]+[ ,]+[\d.-]+[ ,]+([\d.]+)[ ,]+([\d.]+)"/.exec(tag);
    if (!box) return null;
    [width, height] = [Number(box[1]), Number(box[2])];
  }
  return width > 0 && height > 0 ? { width, height } : null;
}
