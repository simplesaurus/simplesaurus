// Simplesaurus's hidden blocks: what a document keeps that Markdown has no
// place for. Each is an HTML comment on lines of its own, kept at the very
// end of the file (moved there on save), so other viewers show nothing:
//
//   <!-- simplesaurus:diagram flow 3f9a1c07 r2     a diagram's source
//   Request -> Cache hit?
//   -->
//   <!-- simplesaurus:archive                       archived copies of links
//   https://valkey.io/docs https://web.archive.org/web/…/https://valkey.io/docs
//   -->
//   <!-- simplesaurus:attachments                   the document's attachments
//   .attachments/brief-3f9a1c2e.pdf | Assignment brief | brief
//   -->
//   <!-- simplesaurus:not-claims                    sentences marked "Not a claim"
//   k3j9a 1x0p2
//   -->
//   <!-- simplesaurus:layout a4 -->                 the page layout
//
// Every reader and writer of these blocks (the app, the `simplesaurus`
// command, export) goes through this module. No editor code here: the
// command imports it.

import { stripReview } from "../review/format";
import { stripFigures } from "../figures";

export const META_KINDS = ["diagram", "archive", "layout", "not-claims", "attachments"] as const;
export type MetaKind = (typeof META_KINDS)[number];

export interface Meta {
  kind: MetaKind;
  /** The words after the kind on the first line ("flow 3f9a1c07 r2", "a4"). */
  head: string;
  /** The lines between the first line and "-->", unescaped. */
  body: string;
}

const KINDS = META_KINDS.join("|");
/** One block, as a whole string. */
const ONE = new RegExp(`^<!--\\s*simplesaurus:(${KINDS})(?:[ \\t]+([^\\n]*?))?[ \\t]*(?:\\n([\\s\\S]*?))?\\n?-->\\s*$`);
/** Every block in a file. Always at the start of a line, so an example in
 *  inline code (`<!-- … -->`) is never mistaken for one. */
const ANYWHERE = new RegExp(`^<!--\\s*simplesaurus:(?:${KINDS})\\s[\\s\\S]*?-->[ \\t]*\\n*`, "gm");

// "-->" would end the comment early: it is written "-&#45;>" and read back.
const escape = (s: string) => s.replace(/&(?=#45;)/g, "&amp;").replace(/--(?=>)/g, "-&#45;");
const unescape = (s: string) => s.replace(/-&#45;>/g, "-->").replace(/&amp;(?=#45;)/g, "&");

/** A block's text → its parts, or null if it isn't one. */
export function parseMeta(text: string): Meta | null {
  const m = ONE.exec(text.trim());
  return m ? { kind: m[1] as MetaKind, head: (m[2] ?? "").trim(), body: unescape(m[3] ?? "") } : null;
}

/** A block's text. With no body it is one line: `<!-- simplesaurus:layout a4 -->`. */
export function writeMeta(kind: MetaKind, head = "", body = ""): string {
  const first = `<!-- simplesaurus:${kind}${head ? ` ${escape(head)}` : ""}`;
  const b = escape(body.trimEnd());
  return b ? `${first}\n${b}\n-->` : `${first} -->`;
}

/** Every block of `kind` in a file, in order. */
export function readMeta(md: string, kind: MetaKind): Meta[] {
  return (md.match(ANYWHERE) ?? []).map(parseMeta).filter((m): m is Meta => m?.kind === kind);
}

/** The file with every block of `kind` replaced by `block` (none: removed). */
export function setMeta(md: string, kind: MetaKind, block: string | null): string {
  const keep = (md.match(ANYWHERE) ?? []).map((b) => b.trim()).filter((b) => parseMeta(b)?.kind !== kind);
  return withBlocks(stripMeta(md), [...keep, ...(block ? [block] : [])]);
}

/** Every hidden block, as text. */
export const metaBlocks = (md: string): string[] => (md.match(ANYWHERE) ?? []).map((b) => b.trim());

const withBlocks = (body: string, blocks: string[]) => (blocks.length ? `${body.trimEnd()}\n\n${blocks.join("\n\n")}\n` : `${body.trimEnd()}\n`);

/** Move every hidden block to the end of the file. Run on save. */
export function metaToEnd(md: string): string {
  const found = metaBlocks(md);
  return found.length ? withBlocks(stripMeta(md), found) : md;
}

/** The file without its hidden blocks. */
export function stripMeta(md: string): string {
  return md.replace(ANYWHERE, "").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/** Markdown for other tools: no hidden blocks, no pending suggestions or
 *  notes, no figure markers. */
export function cleanMarkdown(md: string): string {
  return stripFigures(stripReview(stripMeta(md))).replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

/** The lines of a list block (archive, attachments, not-claims). */
export const metaLines = (m: Meta | undefined) => (m?.body ?? "").split("\n").map((l) => l.trim()).filter(Boolean);

// ------------------------------------------------------------ list blocks

/** archive: one "original copy" pair a line. */
export function parseArchive(m: Meta | undefined): Map<string, string> {
  const map = new Map<string, string>();
  for (const line of metaLines(m)) {
    const [orig, copy] = line.split(/\s+/);
    if (orig && copy) map.set(orig, copy);
  }
  return map;
}
export const archiveBlock = (map: Map<string, string>) => (map.size ? writeMeta("archive", "", [...map].map(([o, c]) => `${o} ${c}`).join("\n")) : null);

export interface Attachment {
  /** From the library: ".attachments/essay-brief-3f9a1c2e.pdf". */
  path: string;
  label: string;
  /** The assignment brief: opened first, and what agents read first. */
  brief: boolean;
}

/** attachments: "path | label | brief" a line. */
export function parseAttachments(m: Meta | undefined): Attachment[] {
  return metaLines(m)
    .map((l) => l.split("|").map((p) => p.trim()))
    .filter(([p]) => p?.startsWith(".attachments/"))
    .map(([path, label, flags]) => ({ path, label: label || path.split("/").pop()!, brief: /\bbrief\b/.test(flags ?? "") }));
}
// "|" would split a label: it becomes "/".
export const attachmentsBlock = (list: Attachment[]) =>
  list.length ? writeMeta("attachments", "", list.map((a) => `${a.path} | ${a.label.replace(/\|/g, "/")}${a.brief ? " | brief" : ""}`).join("\n")) : null;

/** not-claims: sentence fingerprints, six a line to keep diffs readable. */
export const parseNotClaims = (m: Meta | undefined) => new Set(metaLines(m).flatMap((l) => l.split(/\s+/)));
export function notClaimsBlock(keys: Iterable<string>): string | null {
  const list = [...new Set(keys)];
  const lines: string[] = [];
  for (let i = 0; i < list.length; i += 6) lines.push(list.slice(i, i + 6).join(" "));
  return list.length ? writeMeta("not-claims", "", lines.join("\n")) : null;
}

// ----------------------------------------------------------------- layout

export type Layout = "page" | "full" | "a4" | "a4-landscape" | "a4-book";

export const LAYOUTS: { id: Layout; name: string; hint: string }[] = [
  { id: "page", name: "Page", hint: "One long sheet" },
  { id: "full", name: "Full width", hint: "No paper, the window's width" },
  { id: "a4", name: "A4 portrait", hint: "Printed-size pages" },
  { id: "a4-landscape", name: "A4 landscape", hint: "Wide pages, for tables and diagrams" },
  { id: "a4-book", name: "A4 book", hint: "Two pages side by side" },
];

export const isLayout = (s: string | undefined): s is Layout => LAYOUTS.some((l) => l.id === s);
/** layout: one line, `<!-- simplesaurus:layout a4 -->`; none means "page". */
export const parseLayout = (m: Meta | undefined): Layout => (isLayout(m?.head) ? m!.head : "page") as Layout;
export const layoutBlock = (l: Layout) => (l === "page" ? null : writeMeta("layout", l));
