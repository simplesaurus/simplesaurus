// Markdown put into a document with its citations made proper ones: what an
// add-on inserts (document/insert, addons/protocol.ts). The Markdown cites
// with footnote markers named as the add-on likes ([^uniprot]), and gives
// each one's details. Each becomes a reference entry in the document's
// reference list, written as Simplesaurus writes them (citestyle.ts), under
// a free key, or the key of an entry that already cites the same address;
// the markers are renamed to match.
//
// It can draw Simplesaurus's own diagrams too: a line "[[diagram:name]]"
// is replaced by the diagram `diagrams.name` ({ kind, source, caption? }),
// as the file keeps it (chart-file.ts); with a caption it is a numbered
// figure. "[[fig:name]]" refers to such a figure, or "[[fig:<id>]]" to
// one already in the document: each becomes "Figure N", kept numbered.
//
// No editor and no Node here: the window and the command both use it.

import { citesAddress, entryMarkdown, freeKeyAmong, keyForUrl, type Citation } from "../citestyle";
import { metaBlocks } from "./meta";
import { diagramMarkdown } from "../diagrams/chart-file";
import { KINDS, diagramWarnings, type DiagramKind } from "../diagrams/render";
import { diagramCaption, figureId, figureIds, renumberFigures } from "../figures";

const REFS_TAIL = /(?:^|\n\n)((?:\[\^[^\]\s]+\]:[^\n]*(?:\n(?![\n[])[^\n]*)*(?:\n\n|\n(?=\[\^)|$))+)$/;

/** The bibliography entries at the end of `body` (its hidden blocks taken
 *  off, no blank lines after it), a blank line or a single line break
 *  apart: where they start and their text. The one reading of "the entries
 *  at the end", for everything that keeps them there or leaves them out. */
export function refsTail(body: string): { index: number; text: string } | null {
  const tail = REFS_TAIL.exec(body);
  return tail ? { index: tail.index, text: tail[1]! } : null;
}

export class InsertError extends Error {}

const MARKER = /\[\^([^\]\s]+)\](?!:)/g;
const FIELD_MAX = 1000;

/** A source's details as given, checked: an https address or a DOI, and
 *  each part one line of text. */
export function checkedSource(ref: string, raw: unknown): Citation {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new InsertError(`source ${ref} must be an object`);
  const o = raw as Record<string, unknown>;
  const line = (k: string): string | undefined => {
    const v = o[k];
    if (v === undefined || v === null || v === "") return undefined;
    if (typeof v !== "string") throw new InsertError(`source ${ref}: ${k} must be text`);
    const t = v.replace(/\s+/g, " ").trim();
    if (t.length > FIELD_MAX) throw new InsertError(`source ${ref}: ${k} is longer than ${FIELD_MAX} characters`);
    return t || undefined;
  };
  const doi = line("doi")?.replace(/^https?:\/\/(?:dx\.)?doi\.org\//i, "");
  if (doi && !/^10\.\d{4,}\/\S+$/.test(doi)) throw new InsertError(`source ${ref}: doi isn't a DOI (10.…)`);
  const url = line("url") ?? (doi ? `https://doi.org/${doi}` : undefined);
  if (!url || !/^https?:\/\/[^\s<>]+$/i.test(url)) throw new InsertError(`source ${ref} needs a url (https://…) or a doi`);
  const authors = o.authors === undefined ? [] : o.authors;
  if (!Array.isArray(authors) || authors.some((a) => typeof a !== "string")) throw new InsertError(`source ${ref}: authors must be a list of names`);
  const c: Citation = { url, authors: authors.map((a) => (a as string).replace(/\s+/g, " ").trim()).filter(Boolean).slice(0, 50) };
  for (const k of ["title", "container", "publisher", "date", "version", "accessed", "kind"] as const) {
    const v = line(k);
    if (v) c[k] = v;
  }
  if (doi) c.doi = doi;
  return c;
}

/** The document's entries, by key. */
function entriesIn(body: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of body.matchAll(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm)) out.set(m[1]!, m[2]!);
  return out;
}

const linksIn = (entry: string) => [...entry.matchAll(/<([^>]+)>|\]\(([^)\s]+)\)|(https?:\/\/\S+|10\.\d{4,}\/\S+)/g)].map((m) => (m[1] ?? m[2] ?? m[3]!).replace(/[).,;]+$/, ""));

/** What goes in besides the Markdown. */
export interface InsertParts {
  sources?: Record<string, unknown>;
  diagrams?: Record<string, unknown>;
  /** Where: an offset in the text; or the end of the section under this
   *  heading; or after the paragraph holding this text. None: the end. */
  at?: number | null | undefined;
  section?: string | undefined;
  after?: string | undefined;
}

/** Where code blocks and HTML comments are: no heading or text is found there. */
function hiddenRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const re of [/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, /<!--[\s\S]*?-->/g]) for (const m of text.matchAll(re)) out.push([m.index!, m.index! + m[0].length]);
  return out;
}

/** The end of the section under the heading `name` (its exact text, or the
 *  start of just one heading's), before the next heading of its level or
 *  higher, or `bodyEnd`. */
export function sectionEnd(text: string, name: string, bodyEnd: number): number {
  const skip = hiddenRanges(text);
  const hs = [...text.matchAll(/^(#{1,6})[ \t]+(.+?)[ \t]*#*[ \t]*$/gm)]
    .filter((m) => m.index! < bodyEnd && !skip.some(([a, b]) => m.index! >= a && m.index! < b))
    .map((m) => ({ level: m[1]!.length, text: m[2]!.trim(), at: m.index! }));
  const want = name.replace(/^#+\s*/, "").trim().toLowerCase();
  const exact = hs.filter((h) => h.text.toLowerCase() === want);
  const found = exact.length ? exact : hs.filter((h) => h.text.toLowerCase().startsWith(want));
  const list = hs.map((h) => `${"#".repeat(h.level)} ${h.text}`).join("; ") || "it has none";
  if (found.length !== 1) throw new InsertError(found.length ? `“${name}” matches ${found.length} headings: use the full heading text (${list})` : `no heading “${name}” (${list})`);
  const h = found[0]!;
  const next = hs.find((n) => n.at > h.at && n.level <= h.level);
  return Math.min(next ? next.at : bodyEnd, bodyEnd);
}

/** The end of the paragraph holding `phrase` (outside code and comments). */
export function paragraphEnd(text: string, phrase: string, bodyEnd: number): number {
  const skip = hiddenRanges(text);
  for (let i = text.indexOf(phrase); i >= 0 && i < bodyEnd; i = text.indexOf(phrase, i + 1)) {
    if (skip.some(([a, b]) => i < b && i + phrase.length > a)) continue;
    const end = text.indexOf("\n\n", i);
    return Math.min(end < 0 ? bodyEnd : end, bodyEnd);
  }
  throw new InsertError(`no paragraph has “${phrase}”`);
}

export interface Inserted {
  text: string;
  /** Each source's key in the reference list, by the add-on's name for it. */
  keys: Record<string, string>;
  /** Each captioned diagram's figure id, by its name. */
  figures: Record<string, string>;
  /** What a diagram's drawing left out (diagramWarnings). */
  warnings: string[];
}

const DIAGRAM_LINE = /^[ \t]*\[\[diagram:\s*([A-Za-z0-9_-]+)\s*\]\][ \t]*$/gm;
const FIG_REF = /\[\[fig:\s*([A-Za-z0-9_-]+)\s*\]\]/g;

/** `text` with `markdown` put in (see the top), as a block of its own at
 *  `at` (null: the end of the text, above the reference list). */
export function insertMarkdown(text: string, markdown: string, parts: InsertParts = {}): Inserted {
  if (typeof markdown !== "string" || !markdown.trim()) throw new InsertError("insert needs some markdown");
  const given = typeof parts.diagrams === "object" && parts.diagrams !== null && !Array.isArray(parts.diagrams) ? (parts.diagrams as Record<string, unknown>) : {};
  const placed = [...markdown.matchAll(DIAGRAM_LINE)].map((m) => m[1]!);
  for (const name of placed) if (!Object.hasOwn(given, name)) throw new InsertError(`[[diagram:${name}]] has no diagram: give it in diagrams.${name}`);
  for (const name of Object.keys(given)) if (!placed.includes(name)) throw new InsertError(`diagram ${name} isn't placed: put [[diagram:${name}]] on a line of its own`);
  if (new Set(placed).size !== placed.length) throw new InsertError("a diagram is placed twice");
  const taken = figureIds(text);
  const figures: Record<string, string> = {};
  const blocks = new Map<string, string>();
  const warnings: string[] = [];
  for (const name of placed) {
    const raw = given[name];
    const o = (typeof raw === "object" && raw !== null && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
    const kind = o.kind;
    if (typeof kind !== "string" || !KINDS.some((k) => k.kind === kind)) throw new InsertError(`diagram ${name}: kind must be one of ${KINDS.map((k) => k.kind).join(", ")}`);
    if (typeof o.source !== "string" || !o.source.trim()) throw new InsertError(`diagram ${name} needs its source`);
    const d = diagramMarkdown(kind as DiagramKind, o.source);
    if (!d) throw new InsertError(`diagram ${name}: its source draws nothing`);
    warnings.push(...diagramWarnings(kind as DiagramKind, o.source).map((w) => `diagram ${name}: ${w}`));
    let block = d.markdown;
    if (o.caption !== undefined) {
      if (typeof o.caption !== "string" || !o.caption.trim() || /\n/.test(o.caption.trim())) throw new InsertError(`diagram ${name}: caption must be one line of text`);
      const id = figureId(o.caption, [...taken, ...Object.values(figures)]);
      figures[name] = id;
      // The caption after the diagram's block, before a line chart's table.
      const fence = /^```[\s\S]*?\n```/.exec(block)![0];
      block = block.replace(fence, `${fence}\n\n${diagramCaption(id, o.caption)}`);
    }
    blocks.set(name, block);
  }
  // References: to a figure named here, or one already in the document.
  for (const m of markdown.matchAll(FIG_REF)) {
    const ref = m[1]!;
    if (!Object.hasOwn(figures, ref) && !taken.includes(ref))
      throw new InsertError(Object.hasOwn(given, ref) ? `[[fig:${ref}]]: diagram ${ref} has no caption, so it isn't a figure` : `[[fig:${ref}]] is no figure: name a captioned diagram given here, or a figure id in the document (${taken.join(", ") || "it has none"})`);
  }
  const body = markdown.replace(FIG_REF, (_, ref: string) => `[[fig:${figures[ref] ?? ref}]]`).replace(DIAGRAM_LINE, (_, name: string) => blocks.get(name)!);
  const r = insertWithCitations(text, body, parts.sources ?? {}, placeOf(text, parts));
  // Numbered, and the references made links, as a save does.
  return { text: renumberFigures(r.text), keys: r.keys, figures, warnings };
}

/** The offset `parts` asks for (one way only), or null for the end. */
function placeOf(text: string, parts: InsertParts): number | null {
  const ways = [parts.at !== undefined && parts.at !== null, !!parts.section, !!parts.after].filter(Boolean).length;
  if (ways > 1) throw new InsertError("give one of at, section and after");
  if (typeof parts.section === "string" && parts.section.trim()) return sectionEnd(text, parts.section, mainEndOf(text));
  if (typeof parts.after === "string" && parts.after.trim()) return paragraphEnd(text, parts.after, mainEndOf(text));
  return parts.at ?? null;
}

/** Where the text before the reference list (and the hidden blocks) ends. */
function mainEndOf(text: string): number {
  const hidden = metaBlocks(text);
  const hiddenAt = hidden.length ? Math.min(...hidden.map((h) => text.lastIndexOf(h)).filter((i) => i >= 0), text.length) : text.length;
  const body = text.slice(0, hiddenAt).trimEnd();
  const tail = refsTail(body);
  return tail ? tail.index : body.length;
}

/** `text` with `markdown` put in at `at` (null: the end of the text, above
 *  the reference list), as a block of its own; its sources added to the
 *  reference list; and its markers renamed to their keys. */
export function insertWithCitations(text: string, markdown: string, sources: Record<string, unknown>, at: number | null = null): { text: string; keys: Record<string, string> } {
  if (typeof markdown !== "string" || !markdown.trim()) throw new InsertError("insert needs some markdown");
  if (/^\[\^[^\]\s]+\]:/m.test(markdown)) throw new InsertError("the markdown has a footnote definition of its own: give each source in sources instead");
  const given = typeof sources === "object" && sources !== null && !Array.isArray(sources) ? sources : {};
  const cited = [...new Set([...markdown.matchAll(MARKER)].map((m) => m[1]!))];
  for (const ref of cited) if (!Object.hasOwn(given, ref)) throw new InsertError(`[^${ref}] has no source: give its details in sources.${ref}`);
  for (const ref of Object.keys(given)) if (!cited.includes(ref)) throw new InsertError(`source ${ref} isn't cited in the markdown: cite it with [^${ref}]`);

  // Where the body ends: before the hidden blocks, which are at the end.
  const hidden = metaBlocks(text);
  const hiddenAt = hidden.length ? Math.min(...hidden.map((h) => text.lastIndexOf(h)).filter((i) => i >= 0), text.length) : text.length;
  const body = text.slice(0, hiddenAt).trimEnd();
  const tail = refsTail(body);
  const mainEnd = tail ? tail.index : body.length;
  if (at !== null && (!Number.isInteger(at) || at < 0 || at > mainEnd)) throw new InsertError(`at must be a place in the text before its reference list (0 to ${mainEnd})`);

  // Each source's key: an entry already citing its address, or a free one.
  const existing = entriesIn(body);
  const used = new Set([...existing.keys(), ...[...text.matchAll(MARKER)].map((m) => m[1]!)]);
  const keys: Record<string, string> = {};
  const added: string[] = [];
  for (const ref of cited) {
    const c = checkedSource(ref, given[ref]);
    const same = [...existing].find(([, e]) => citesAddress(linksIn(e), c.url))?.[0];
    if (same) {
      keys[ref] = same;
      continue;
    }
    const key = freeKeyAmong((k) => used.has(k), keyForUrl(c.url));
    used.add(key);
    const entry = entryMarkdown(c);
    existing.set(key, entry);
    added.push(`[^${key}]: ${entry}`);
    keys[ref] = key;
  }
  const block = markdown.trim().replace(MARKER, (_, ref: string) => `[^${keys[ref]}]`);

  const where = at ?? mainEnd;
  const before = body.slice(0, where).replace(/\s+$/, "");
  const between = body.slice(where, mainEnd).replace(/^\s+/, "").trimEnd();
  const refs = [tail?.text.trim(), ...added].filter(Boolean).join("\n\n");
  const out = [before, block, between, refs].filter(Boolean).join("\n\n") + "\n" + (hidden.length ? "\n" + text.slice(hiddenAt).replace(/^\s+/, "") : "");
  return { text: out.replace(/\n*$/, "\n"), keys };
}
