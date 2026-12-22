// What is known of a source beyond what its entry shows. An entry is text
// ("Lovelace, A. (2024). *Title*. Journal. <https://…>"), which is all a
// reader needs; an export that writes sources as data (csl.ts: a .bib
// file, [@key] citations) wants the full names, the volume and the pages
// too. They are kept in a hidden block, one source a line, as JSON:
//
//   <!-- simplesaurus:sources
//   {"title":"…","authors":["Lovelace, Ada"],"date":"2024-03-01","volume":"3",…}
//   -->
//
// The entry has the last word. A line belongs to the entry with its
// address, whatever the entry's key (so renaming a key, or merging two
// copies of a document, can't tie it to another source); and a field the
// writer has changed in the entry is taken from the entry (`sourceOf`).
// Nothing need tidy the block: a line whose entry is gone is passed over,
// and dropped the next time one is added.

import { citesAddress, entryAddresses, entryFieldsOf, entryMarkdown, sourceInfo, type Citation } from "../citestyle";
import { metaLines, readMeta, setMeta, writeMeta, type Meta } from "./meta";

const TEXT = ["title", "container", "publisher", "date", "url", "doi", "type", "volume", "issue", "pages", "isbn", "issn", "place"] as const;

/** A source's own address, as entries write it. */
const addressOf = (c: Citation) => (c.doi ? `https://doi.org/${c.doi}` : c.url);

/** One line of the block, or null for one that can't be read. */
function readLine(line: string): Citation | null {
  let raw: unknown;
  try {
    raw = JSON.parse(line);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const o = raw as Record<string, unknown>;
  const c: Citation = { url: "", authors: Array.isArray(o.authors) ? o.authors.filter((a): a is string => typeof a === "string") : [] };
  for (const k of TEXT) {
    const v = o[k];
    if (typeof v === "string" && v) c[k] = v;
  }
  return addressOf(c) ? c : null;
}

/** Every source's details in the blocks (two people adding one at the same
 *  time in a live room can leave two). */
export const sourceDetails = (blocks: (Meta | undefined)[]): Citation[] => blocks.flatMap(metaLines).map(readLine).filter((c): c is Citation => c !== null);

/** The block with `c`'s details added, in place of any for the same
 *  address, and without those `cited` says no entry has; null when there is
 *  nothing to keep: nothing was found for it, no entry has its address, or
 *  it is an internal record, whose entry says all there is. */
export function withSourceDetails(blocks: (Meta | undefined)[], c: Citation, cited: (address: string) => boolean): string | null {
  const address = addressOf(c);
  if (!c.title || !address || c.kind || c.version || (c.source !== undefined && c.source !== "citoid" && c.source !== "page") || !cited(address)) return null;
  const line: Record<string, unknown> = {};
  for (const k of TEXT) if (c[k]) line[k] = c[k]!.replace(/\s+/g, " ").trim();
  if (c.doi) delete line.url;
  line.authors = c.authors;
  const others = sourceDetails(blocks).filter((o) => !citesAddress([addressOf(o)], address) && cited(addressOf(o)));
  return writeMeta("sources", "", [...others, line].map((x) => JSON.stringify(x)).join("\n"));
}

/** The file with `c`'s details kept (the command's side of it). */
export function keepSourceDetails(md: string, c: Citation): string {
  const entries = [...md.matchAll(/^\[\^[^\]\s]+\]:[ \t]*(.*)$/gm)].map((m) => entryAddresses(m[1] ?? ""));
  const block = withSourceDetails(readMeta(md, "sources"), c, (address) => entries.some((e) => citesAddress(e, address)));
  return block === null ? md : setMeta(md, "sources", block);
}

const unescaped = (s: string) => s.replace(/\\([!-/:-@[-`{-~])/g, "$1");

/** An entry written in Markdown, as fields: every field of one Simplesaurus
 *  wrote, and what can be made out of one written by hand. */
export function readEntry(entry: string): Citation {
  const title = unescaped(/(?<![\\*])\*((?:\\.|[^*\\])+)\*/.exec(entry)?.[1] ?? "").trim();
  const link = /(?<!!)\[((?:\\.|[^\]\\])*)\]\(((?:[^\s()]|\([^\s()]*\))+)\)|<(https?:[^>\s]+)>/.exec(entry);
  const href = link?.[2] ?? link?.[3] ?? "";
  const text = unescaped(
    entry
      .replace(/(?<!!)\[((?:\\.|[^\]\\])*)\]\((?:[^\s()]|\([^\s()]*\))+\)/g, "$1")
      .replace(/<(https?:[^>\s]+)>/g, "$1")
      .replace(/(?<!\\)\*/g, ""),
  ).trim();
  const fields = entryFieldsOf({ text, title, href, label: unescaped(link?.[1] ?? "") || href });
  if (fields) return fields;
  // By hand: the author and year as the text's citations read them; the
  // title in italics, or the sentence after the year, or all of it.
  const info = sourceInfo(entry);
  const year = info.year && /^\d{4}/.test(info.year) ? info.year.slice(0, 4) : "";
  const after = year ? /^[a-z]?\)?[.,:]?\s*(.+?)(?:\.\s|\.?$)/.exec(text.slice(text.indexOf(year) + 4))?.[1] : undefined;
  const address = entryAddresses(entry)[0] ?? "";
  const doi = /^(?:https?:\/\/(?:dx\.)?doi\.org\/)?(10\.\d{4,}\/\S+)$/i.exec(address)?.[1];
  return {
    authors: info.names,
    title: title || info.title || (after && !/^https?:/.test(after) ? after : "") || text,
    ...(year ? { date: year } : {}),
    url: doi ? "" : address,
    ...(doi ? { doi } : {}),
    source: "none",
  };
}

/** A source as its entry gives it, with what `details` know besides. A
 *  field that no longer reads as those details would have written it was
 *  changed by the writer: the entry's is taken. */
export function sourceOf(entry: string, details: Citation[]): Citation {
  const said = readEntry(entry);
  const addresses = entryAddresses(entry);
  const known = details.filter((d) => citesAddress(addresses, addressOf(d))).at(-1);
  if (!known) return said;
  const wrote = readEntry(entryMarkdown({ ...known, accessed: "1 Jan 2000" }));
  const out: Citation = { ...known };
  const take = (k: "title" | "date" | "container") => {
    if (said[k]) out[k] = said[k];
    else delete out[k];
  };
  if (said.title !== wrote.title) take("title");
  if ((said.date ?? "") !== (wrote.date ?? "")) take("date");
  if (said.container !== wrote.container) {
    take("container");
    delete out.publisher;
  }
  // With no author, an entry starts with the publisher or the site: that
  // is who the document says wrote it.
  if (!out.authors.length || said.authors.join("|") !== wrote.authors.join("|")) out.authors = said.authors;
  if (said.accessed) out.accessed = said.accessed;
  if (said.kind) out.kind = said.kind;
  if (said.version) out.version = said.version;
  return out;
}
