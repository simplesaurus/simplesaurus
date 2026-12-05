// Markdown put into a document with its citations made proper ones: what an
// add-on inserts (document/insert, addons/protocol.ts). The Markdown cites
// with footnote markers named as the add-on likes ([^uniprot]), and gives
// each one's details. Each becomes a reference entry in the document's
// reference list, written as Simplesaurus writes them (citestyle.ts), under
// a free key, or the key of an entry that already cites the same address;
// the markers are renamed to match.
//
// No editor and no Node here: the window and the command both use it.

import { citesAddress, entryMarkdown, freeKeyAmong, keyForUrl, type Citation } from "../citestyle";
import { metaBlocks } from "./meta";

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
