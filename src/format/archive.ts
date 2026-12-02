// Archived copies of links, with nothing hidden: archiving a link replaces
// its address with the Internet Archive's copy, which names the original
// inside it,
//
//   https://web.archive.org/web/20261116093000/https://valkey.io/docs
//                               └ when ──────┘ └ the original ────────┘
//
// so the link (in the text, or a reference entry) goes to the page as it
// was when cited, in any viewer and any export, and Simplesaurus reads the
// original back out of it for "Current / Archived". No editor code here:
// the `simplesaurus` command imports it.
//
// Files from before 1 December 2026 kept the copies in a hidden block,
// `<!-- simplesaurus:archive` with one "original copy" pair a line, and
// the original in the text; `applyArchiveBlock` writes them this way.

import { metaBlocks, parseMeta, parseArchive, setMeta } from "./meta";

import { originalOf } from "./archived-url";
export { ARCHIVED, archivedOn, isArchived, originalOf } from "./archived-url";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Where `url` is written in `md` as an address: a link's target, an
 *  autolink, a bare address; not inside an archived copy's address, and
 *  not followed by more of a longer address. */
function addressRe(url: string) {
  return new RegExp(`(?<!/web/\\d{4,14}(?:[a-z]{2}_)?/)(?<![\\w/:.-])${esc(url)}(?![\\w/?#%&=~+-]|\\.[\\w])`, "g");
}

/** The file with every link to `url` going to `copy` instead (code blocks
 *  left alone). */
export function archiveLinks(md: string, url: string, copy: string): string {
  const parts = md.split(/(^```[\s\S]*?^```[ \t]*$)/m);
  return parts.map((p, i) => (i % 2 ? p : p.replace(addressRe(url), copy))).join("");
}

/** The archived copies linked in a file: original -> copy. */
export function archivedLinks(md: string): Map<string, string> {
  const out = new Map<string, string>();
  // An address may hold brackets in pairs, as Wikipedia's do
  // ("/wiki/Redis_(software)"): a pair is part of it, where the bracket
  // that closes a Markdown link around it is not. (It was cut short at the
  // first bracket.)
  for (const m of md.matchAll(/https?:\/\/web\.archive\.org\/web\/\d{4,14}(?:[a-z]{2}_)?\/(?:[^\s<>()\]]|\([^\s<>()]*\))*(?:[^\s<>()\].,;:!?'"]|\([^\s<>()]*\))/g)) {
    // Not a figure's image (an "id_" copy): that is the image, not a link.
    if (/\/web\/\d+id_\//.test(m[0])) continue;
    out.set(originalOf(m[0]), m[0]);
  }
  return out;
}

/** The file with an old hidden archive block applied to its links, and
 *  the block gone. Run when a file is read. */
export function applyArchiveBlock(md: string): string {
  const blocks = metaBlocks(md).filter((b) => parseMeta(b)?.kind === "archive");
  if (!blocks.length) return md;
  let out = setMeta(md, "archive", null);
  for (const b of blocks) for (const [url, copy] of parseArchive(parseMeta(b)!)) out = archiveLinks(out, url, copy);
  return out;
}
