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
//   <!-- simplesaurus:sources                       what a source's entry doesn't show (source-details.ts)
//   {"title":"…","authors":["Lovelace, Ada"],"volume":"3",…}
//   -->
//   <!-- simplesaurus:layout a4 -->                 the page layout
//   <!-- simplesaurus:sync off -->                  kept on this computer: left out of sync (kept.rs)
//   <!-- simplesaurus:figure fig-x 3f9a1c07 diagram -->  a figure's details (figures.ts)
//   <!-- simplesaurus:table tbl-x 3f9a1c07 -->      a numbered table, equation or theorem (numbered.ts)
//   <!-- simplesaurus:ai                            Claude sessions that worked on it (ai-use.ts)
//   5fa0040a-… words=812 reviews=0 first=2026-11-30 last=2026-11-30
//   -->
//
// YAML front matter (Obsidian's Properties, "---" … "---" at the top) is
// kept byte for byte at the top of the file. The editor never sees it as
// YAML: forEditor makes it a hidden "properties" block at the end, like the
// others (so it goes into a live room with the rest of the document), and
// metaToEnd puts it back at the top on save.
//
// Every reader and writer of these blocks (the app, the `simplesaurus`
// command, export) goes through this module. No editor code here: the
// command imports it.

import { stripReview } from "../review/format";
import { figuresIn, figuresToEnd, renumberFigures, stripFigures } from "../figures";
import { readNumbered, renumberNumbered, stripNumbered, tieNumbered } from "../numbered";
import { renumberHeadings, stripContentsMark } from "../headings";
import { stripDecisions, upgradeDecisions } from "../decisions/format";
import { drawingsOnly, hasDiagramFence, redrawCharts, upgradeCharts } from "../diagrams/chart-file";
import { reviewIn } from "../review/file-form";
import { applyArchiveBlock } from "./archive";
import { citedAgain, definitionsToEnd } from "./definitions";

export const META_KINDS = ["diagram", "archive", "layout", "not-claims", "attachments", "properties", "figure", "table", "equation", "theorem", "ai", "sync", "export", "sources"] as const;
export type MetaKind = (typeof META_KINDS)[number];

export interface Meta {
  kind: MetaKind;
  /** The words after the kind on the first line ("flow 3f9a1c07 r2", "a4"). */
  head: string;
  /** The lines between the first line and "-->", unescaped. */
  body: string;
}

// A figure's details are a block only in their keyed form (figures.ts):
// the old form stays where it is, after its caption, until figuresToEnd.
const KINDS = META_KINDS.map((k) => (k === "figure" ? "figure(?=[ \\t]+[a-z0-9][a-z0-9-]*[ \\t]+[0-9a-f]{8}(?:[ \\t]|-->))" : k)).join("|");
/** One block, as a whole string. */
const ONE = new RegExp(`^<!--\\s*simplesaurus:(${KINDS})(?:[ \\t]+([^\\n]*?))?[ \\t]*(?:\\n([\\s\\S]*?))?\\n?-->\\s*$`);
/** Every block in a file. Always at the start of a line, so an example in
 *  inline code (`<!-- … -->`) is never mistaken for one. */
const ANYWHERE = new RegExp(`^<!--\\s*simplesaurus:(?:${KINDS})\\s[\\s\\S]*?-->[ \\t]*\\n*`, "gm");

// "-->" would end the comment early: it is written "-&#45;>" and read back.
// A "&" that could be read as the start of an escape is escaped itself, and
// both are read back in one pass, so what one gives back isn't read again.
const escape = (s: string) => s.replace(/&(?=#45;|amp;)/g, "&amp;").replace(/--(?=>)/g, "-&#45;");
const unescape = (s: string) => s.replace(/-&#45;>|&amp;(?=#45;|amp;)/g, (m) => (m === "-&#45;>" ? "-->" : "&"));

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

/** The block that keeps a document on this computer, out of sync: the app's
 *  Rust side reads it (src-tauri/src/kept.rs), in exactly this spelling. */
export const SYNC_OFF = "<!-- simplesaurus:sync off -->";
/** Is the document kept on this computer? */
export const keptHere = (md: string): boolean => readMeta(md, "sync").some((m) => m.head === "off");
/** The document kept on this computer, or synced again. */
export const keepHere = (md: string, on: boolean): string => setMeta(md, "sync", on ? SYNC_OFF : null);

/** Every block of `kind` in a file, in order. */
export function readMeta(md: string, kind: MetaKind): Meta[] {
  return metaBlocks(md).map(parseMeta).filter((m): m is Meta => m?.kind === kind);
}

/** The file with every block of `kind` replaced by `block` (none: removed). */
export function setMeta(md: string, kind: MetaKind, block: string | null): string {
  const keep = metaBlocks(md).filter((b) => parseMeta(b)?.kind !== kind);
  return withBlocks(stripMeta(md), [...keep, ...(block ? [block] : [])]);
}

/** Every hidden block, as text (none inside front matter). */
export const metaBlocks = (md: string): string[] => (splitFrontMatter(md).body.match(ANYWHERE) ?? []).map((b) => b.trim());

const withBlocks = (body: string, blocks: string[]) => (blocks.length ? `${body.trimEnd()}\n\n${blocks.join("\n\n")}\n` : `${body.trimEnd()}\n`);

/** Move every hidden block to the end of the file, and the properties
 *  block (front matter, in the editor) back to the top. Run on save. */
export function metaToEnd(md: string): string {
  md = definitionsToEnd(citedAgain(tieNumbered(figuresToEnd(md))));
  const found = metaBlocks(md);
  if (!found.length) return md;
  const props = found.map(parseMeta).filter((m) => m?.kind === "properties").at(-1);
  const moved = withBlocks(stripMeta(md), found.filter((b) => parseMeta(b)?.kind !== "properties"));
  if (!props) return moved;
  // The editor's front matter replaces any in the text (there is none, normally).
  const body = splitFrontMatter(moved).body.replace(/^\n+/, "");
  const blank = Math.max(0, Number.parseInt(props.head, 10) || 0);
  return body.trim() ? `${props.body}\n${"\n".repeat(blank)}${body}` : `${props.body}\n`;
}

/** The file without its hidden blocks (front matter stays). */
export function stripMeta(md: string): string {
  const { front, body } = splitFrontMatter(md);
  const lead = front ? /^\n*/.exec(body)![0] : "";
  const rest = body.slice(lead.length).replace(ANYWHERE, "").replace(/\n{3,}/g, "\n\n").trimEnd();
  return front && !rest ? `${front}\n` : `${front}${lead}${rest}\n`;
}

/** Markdown for other tools: no hidden blocks, no pending suggestions or
 *  notes, no figure markers, decisions as plain text (decisions/format.ts),
 *  diagrams as their drawings. Front matter stays at the top. `ink`: drawings
 *  made by hand keep their strokes (chart-file.ts drawingsOnly). */
export function cleanMarkdown(md: string, ink = false): string {
  const { front, body } = splitFrontMatter(metaToEnd(md));
  // Diagrams as their drawings alone: their sources are for Simplesaurus.
  const clean = drawingsOnly(stripDecisions(stripContentsMark(stripNumbered(stripFigures(stripReview(stripMeta(body)))))), ink).replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
  if (!front) return clean;
  const rest = clean.replace(/^\n+/, "");
  return rest.trim() ? `${front}${/^\n*/.exec(body)![0] || "\n"}${rest}` : `${front}\n`;
}

// ----------------------------------------------------------- front matter

/** YAML front matter: "---" on the first line, then a key ("tags:") or a
 *  comment (a blank line or anything else after "---" is a horizontal rule,
 *  as Pandoc reads it), up to a line "---" or "...". */
const FRONT = /^---[ \t]*\r?\n(?:(?:#|[^\s#:-][^\n]*?:(?=[ \t\r\n]))[\s\S]*?\r?\n)?(?:---|\.\.\.)[ \t]*(?=\r?\n|$)/;

/** The file's front matter (from "---" to the closing line, without its
 *  line break; "" if it has none) and everything after it. */
export function splitFrontMatter(md: string): { front: string; body: string } {
  const m = FRONT.exec(md);
  return m ? { front: m[0], body: md.slice(m[0].length) } : { front: "", body: md };
}

/** The text after the front matter: for titles, previews, word counts and
 *  pages (HTML and PDF), which leave the properties out. */
export const withoutFrontMatter = (md: string): string => {
  const { front, body } = splitFrontMatter(md);
  return front ? body.replace(/^\r?\n/, "").replace(/^(?:[ \t]*\r?\n)+/, "") : md;
};

/** File text as the editor takes it: figures' details at the end, in the
 *  keyed form (figures.ts), and front matter as a hidden properties block
 *  at the end (its head is the number of blank lines after it). Decisions in
 *  the old comment form are written in the new (decisions/format.ts). */
/** A file's reference placeholders ([[sec:Words]], [[fig:id]], [[tbl:id]],
 *  [[eq:id]], [[thm:id]]) as references, as the command's save makes them
 *  and in its order (cli/core.ts). A file with none is returned as it is. */
export function resolvePlaceholders(md: string): string {
  if (!/\[\[(?:fig|tbl|eq|thm|sec):/.test(md)) return md;
  // One that points at nothing stays as written, as in the editor (the
  // command's save makes it "Figure ?"): set aside while the rest are made.
  const ids = new Set([...figuresIn(md).map((f) => f.id), ...readNumbered(md).items.map((x) => x.id)]);
  const aside = "\u0001";
  const held = md.replace(/\[\[(fig|tbl|eq|thm):\s*([a-z0-9-]+)\s*\]\]/g, (whole, kind: string, id: string) =>
    ids.has(kind === "fig" || id.startsWith(`${kind}-`) ? id : `${kind}-${id}`) ? whole : whole.replace("[[", aside));
  return renumberHeadings(renumberNumbered(renumberFigures(held))).replaceAll(aside, "[[");
}

export function forEditor(md: string): string {
  // Suggestions and notes, written for people in the file, as the editor's inline form (review/file-form.ts).
  // Archived copies kept in a hidden block (older files): put in their links (format/archive.ts).
  // A source entry left in the middle goes to the end with the others (definitions.ts).
  md = definitionsToEnd(citedAgain(reviewIn(upgradeDecisions(applyArchiveBlock(figuresToEnd(md))))));
  // References written as placeholders, as an agent writes them, as references.
  md = resolvePlaceholders(md);
  // Every diagram drawn from its source, and those in older forms written
  // with their source under their drawing (chart-file.ts).
  if (hasDiagramFence(md) || /simplesaurus:diagram \w/.test(md)) md = redrawCharts(upgradeCharts(metaToEnd(md)));
  const { front, body } = splitFrontMatter(md);
  if (!front) return md;
  const blank = Math.max(0, (/^(?:\r?\n)*/.exec(body)![0].match(/\n/g)?.length ?? 0) - 1);
  const rest = body.replace(/^(?:\r?\n)+/, "").trimEnd();
  const block = writeMeta("properties", String(blank), front);
  return rest ? `${rest}\n\n${block}\n` : `${block}\n`;
}

/** The keys of a properties block, for the editor's hint ("tags, aliases"). */
export const propertyKeys = (m: Meta | undefined): string[] =>
  [...(m?.body ?? "").matchAll(/^([^\s#:-][^:\n]*?):(?=[ \t\r\n]|$)/gm)].map((k) => k[1].trim().replace(/^["']|["']$/g, ""));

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

/** export: one line, `<!-- simplesaurus:export report -->`: the style the
 *  writer chose for this document in the Export window (print.ts PRESETS),
 *  so it is exported the same way on every computer. None: the style last
 *  used on this computer. Written only when the writer picks a style. */
export const parseExportStyle = (m: Meta | undefined): string | null => (m && /^[a-z][a-z0-9-]*$/.test(m.head) ? m.head : null);
export const exportStyleBlock = (style: string) => writeMeta("export", style);

/** The layout of a document that stores none: the person's own choice
 *  (Settings → Editor → Pages; the app and the command each set it from
 *  the settings file), "page" until then. A document stores a layout only
 *  when one was chosen for it that isn't this, so it follows the default
 *  wherever it is opened. */
let defaultLayout: Layout = "page";
export const getDefaultLayout = (): Layout => defaultLayout;
export const setDefaultLayout = (l: unknown) => void (defaultLayout = isLayout(typeof l === "string" ? l : undefined) ? (l as Layout) : "page");

/** layout: one line, `<!-- simplesaurus:layout a4 -->`; none means the default. */
export const parseLayout = (m: Meta | undefined): Layout => (isLayout(m?.head) ? m!.head : defaultLayout) as Layout;
/** The line that stores layout `l`: none for the default (so "page" is
 *  written out when the default is something else). */
export const layoutBlock = (l: Layout) => (l === defaultLayout ? null : writeMeta("layout", l));
