// Citation styles: how a citation reads in the text (in the editor and in
// exports). Files only ever contain the footnote marker, e.g. [^smith].

import { originalOf } from "./format/archived-url";

export type CitationStyle = "numbers" | "apa" | "harvard" | "chicago" | "mla" | "ieee";

export const STYLES: { id: CitationStyle; name: string; example: string }[] = [
  { id: "numbers", name: "Numbered footnotes", example: "text¹" },
  { id: "apa", name: "APA 7", example: "(Smith & Lee, 2024)" },
  { id: "harvard", name: "Harvard", example: "(Smith and Lee 2024)" },
  { id: "chicago", name: "Chicago author-date", example: "(Smith and Lee 2024)" },
  { id: "mla", name: "MLA 9", example: "(Smith and Lee)" },
  { id: "ieee", name: "IEEE", example: "[1]" },
];

/** Author-date styles put text in the line; the others use a number. */
export const isAuthorDate = (s: CitationStyle) => s === "apa" || s === "harvard" || s === "chicago" || s === "mla";

export interface SourceInfo {
  /** Surnames, or organisation names, in order. */
  names: string[];
  etAl: boolean;
  year: string | null;
  /** A work with no author is cited by its title, as APA does: (Geophagia, 2026). */
  title?: string;
  /** A note of the writer's, not a source (isNote): it has no in-text form. */
  note?: true;
}

/** A site's name from its address, for works with no author or site name. */
export function siteName(url: string | undefined): string {
  try {
    return new URL(url ?? "").host.replace(/^www\./, "");
  } catch {
    return "";
  }
}

/** A name that is only a site's address ("www.example.org", as some lookups
 *  give a page's site), as a name: "example.org". Left as it is, Markdown
 *  makes a link of "www.…", and the entry seems to cite the home page. */
export function plainName(name: string): string {
  const m = /^(?:https?:\/\/(?:www\.)?|www\.)([^\s/]+\.[^\s/]+)\/?$/i.exec(name.trim());
  return m?.[1] ?? name;
}

/** A title as it reads in the text: up to the subtitle, at most four words. */
export function shortTitle(title: string): string {
  const main = title.split(/:\s/)[0].trim();
  const words = main.split(/\s+/);
  if (words.length <= 5) return main;
  const short = words.slice(0, 4);
  // Not ending on "of", "in", "the"…: "Patterns of caching", not "…caching in".
  while (short.length > 1 && /^(a|an|the|of|in|on|at|to|for|and|or|with|by|from)$/i.test(short[short.length - 1])) short.pop();
  return short.join(" ");
}

const ORG = /\b(inc|ltd|llc|plc|gmbh|corp|corporation|company|foundation|university|institute|association|council|agency|department|ministry|group|team|project|organi[sz]ation|society|committee|consortium|press|labs?|systems|software|government|office|bureau|wikipedia|github|google|microsoft|amazon)\b/i;

/** "Lovelace, Ada" -> Lovelace · "Ada Lovelace" -> Lovelace · "Linux Foundation" -> Linux Foundation */
export function surname(name: string): string {
  const n = name.trim().replace(/\s+/g, " ");
  if (n.includes(",")) return n.split(",")[0].trim();
  const words = n.split(" ");
  if (ORG.test(n) || words.length === 1 || words.length > 3) return n;
  // "Ada Lovelace", "Ada M. Lovelace", "Guido van Rossum"
  const particles = /^(van|von|de|der|den|da|di|du|la|le|del|dos|bin|al)$/i;
  let i = words.length - 1;
  while (i > 1 && particles.test(words[i - 1])) i--;
  return words.slice(i).join(" ");
}

/** "Ada Lovelace" -> "Lovelace, A." for reference lists; organisations unchanged. */
export function referenceName(name: string): string {
  const n = name.trim();
  if (ORG.test(n)) return n;
  let family: string;
  let given: string;
  if (n.includes(",")) [family, given] = n.split(",", 2).map((s) => s.trim()) as [string, string];
  else {
    family = surname(n);
    if (family === n) return n;
    given = n.slice(0, n.length - family.length).trim();
  }
  const initials = given
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((g) => (/^[A-Z]\.?$/.test(g) ? g.replace(/\.?$/, ".") : `${g[0].toUpperCase()}.`))
    .join(" ");
  return initials ? `${family}, ${initials}` : family;
}

/** APA reference-list author string: "Lovelace, A., Babbage, C., & Smith, D." */
/** One name per author: "A & B", "A and B" and "A; B" are split. Names
 *  that are organisations ("Johnson & Johnson Inc.") are left whole. */
export function splitAuthors(names: string[]): string[] {
  return names.flatMap((n) => {
    if (ORG.test(n) || !/\s(?:&|and)\s|;/.test(n)) return [n.trim()];
    return n.split(/\s*(?:;|\s&\s|\sand\s)\s*/).map((p) => p.trim()).filter(Boolean);
  });
}

/** The owner of a code-hosting repository ("github.com/rust-lang/regex" ->
 *  "rust-lang"), as the author of last resort for a repository page. */
export function repositoryOwner(url: string | undefined): string | null {
  const m = /^https?:\/\/(?:www\.)?(?:github\.com|gitlab\.com|codeberg\.org|bitbucket\.org)\/([^/?#]+)\/[^/?#]+/.exec(url ?? "");
  return m && !["orgs", "users", "topics", "search", "explore"].includes(m[1]) ? m[1] : null;
}

export function referenceAuthors(names: string[]): string {
  const r = splitAuthors(names).map(referenceName);
  if (r.length === 0) return "";
  if (r.length === 1) return r[0];
  if (r.length > 20) return `${r.slice(0, 19).join(", ")}, … ${r[r.length - 1]}`;
  return `${r.slice(0, -1).join(", ")}, & ${r[r.length - 1]}`;
}

/** Read the author(s) and year out of a bibliography entry's text. Works for
 *  entries Simplesaurus writes ("Lovelace, A., & Babbage, C. (2024). Title…") and
 *  for most hand-written ones ("Linux Foundation, 2024. Valkey…"). */
export function sourceInfo(entry: string): SourceInfo {
  const text = entry.trim();
  // No author and no year: the entry starts with its title in italics,
  // "*Google AI search tells users to eat rocks*. https://…".
  const titled = /^\*([^*]+)\*\.?\s*(?!\s*\()/.exec(text);
  if (titled && !/\(\s*(\d{4}[a-z]?|n\.d\.)[^)]*\)/.test(text)) return { names: [], etAl: false, year: /\b(1[5-9]\d\d|20\d\d)\b/.exec(text.slice(titled[0].length).replace(/<?https?:\S+/g, ""))?.[1] ?? null, title: (titled[1] ?? "").trim() };
  // No author: the entry starts with its year, "(2026). *Geophagia*. …"
  // (as Simplesaurus once wrote them).
  const lead = /^\((\d{4}[a-z]?|n\.d\.)[^)]*\)\.?\s*(.*)$/s.exec(text);
  if (lead) {
    const title = /^\*(.+?)\*/.exec(lead[2])?.[1] ?? /^([^.]+)/.exec(lead[2])?.[1] ?? "";
    return { names: [], etAl: false, year: lead[1], ...(title.trim() && !/^<?https?:/.test(title) ? { title: title.trim() } : {}) };
  }
  const yearM = /\((\d{4}[a-z]?|n\.d\.)[^)]*\)/.exec(text) ?? /\b(1[5-9]\d\d|20\d\d)[a-z]?\b/.exec(text);
  const year = yearM ? yearM[1] : null;
  // The author part ends at the year in brackets, or at the first full stop
  // or comma followed by the year.
  let head = "";
  const paren = text.indexOf(" (");
  if (paren > 0 && yearM && yearM.index === paren + 1) head = text.slice(0, paren);
  else {
    const m = /^(.+?)(?:,\s*|\.\s+|\s+)(?:\(?\d{4})/.exec(text);
    head = m ? m[1] : (/^([^.]+)\./.exec(text)?.[1] ?? "");
  }
  // Drop a full stop that ends the author part, but not one that ends an
  // abbreviation ("Redis Ltd.", "Acme Inc.", an initial "A.").
  if (!/\b(?:Ltd|Inc|Co|Corp|Pty|LLC|Bros|Jr|Sr|[A-Z])\.$/.test(head)) head = head.replace(/\s*\.$/, "");
  head = head.trim();
  // …or with its title in italics, as APA lays it out: "*Geophagia*. (2026). …"
  const italic = /^\*([^*]+)\*$/.exec(head);
  if (italic) return { names: [], etAl: false, year, title: italic[1].trim() };
  // A site's name that Markdown made a link of: its words (see plainName).
  head = head.replace(/\*/g, "").replace(/\[([^\]]+)\]\([^)\s]*\)/g, "$1");
  if (!head || /^<?https?:/.test(head) || head.length > 120) return { names: [], etAl: false, year };

  head = plainName(head);

  const etAl = /\bet al\.?$/i.test(head);
  head = head.replace(/,?\s*et al\.?$/i, "");
  // "Lovelace, A., Babbage, C., & Smith, D." -> person tokens with initials
  const people = [...head.matchAll(/([^,&]+?),\s*((?:[A-Z][a-z]?\.?[\s-]?)+)(?=,|\s*&|$)/g)].map((m) => m[1].replace(/^\s*(&|and)\s+/, "").trim());
  const names = people.length ? people : head.split(/\s*(?:,\s*&|&|,\s+and\s+|\s+and\s+|;)\s*/).filter(Boolean).map(surname);
  return { names, etAl, year };
}

/** A footnote that is a remark of the writer's and not a source: its text
 *  has no year, no address and no title in italics ("By Danie Els in the
 *  absence of the author."). Author-date styles keep its number in the
 *  text, where a source's becomes "(Smith, 2024)", and list it under Notes,
 *  not References. */
export const isNote = (entry: string): boolean =>
  !!entry.trim() && sourceInfo(entry).year === null && !/https?:\/\/|\bdoi\b|\b10\.\d{4,}\/|\*[^*]+\*/i.test(entry);

/** The names of the footnotes in `md` that are notes (isNote). */
export function noteKeys(md: string): Set<string> {
  const out = new Set<string>();
  for (const m of md.matchAll(/^\[\^([^\]\s]+)\]:[ \t]*(.*)$/gm)) if (isNote(m[2] ?? "")) out.add(m[1] ?? "");
  return out;
}

/** Read every entry, then tell apart works by the same author(s) in the
 *  same year with letters (2026a, 2026b), as APA, Harvard and Chicago do,
 *  in order of first citation. `order` lists keys by first citation. */
export function sourceInfos(entries: Map<string, string>, order: string[]): Map<string, SourceInfo> {
  const infos = new Map<string, SourceInfo>();
  const keys = [...order.filter((k) => entries.has(k)), ...[...entries.keys()].filter((k) => !order.includes(k))];
  for (const k of keys) {
    const entry = entries.get(k) ?? "";
    infos.set(k, isNote(entry) ? { ...sourceInfo(entry), note: true } : sourceInfo(entry));
  }
  const groups = new Map<string, string[]>();
  for (const k of keys) {
    const i = infos.get(k)!;
    if (!i.names.length) continue;
    const id = `${i.names.join("|").toLowerCase()}|${i.etAl}|${i.year ?? "n.d."}`;
    groups.set(id, [...(groups.get(id) ?? []), k]);
  }
  for (const ks of groups.values()) {
    if (ks.length < 2) continue;
    ks.forEach((k, n) => {
      const i = infos.get(k)!;
      const letter = String.fromCharCode(97 + (n % 26));
      infos.set(k, { ...i, year: i.year && i.year !== "n.d." ? `${i.year}${letter}` : `n.d.-${letter}` });
    });
  }
  return infos;
}

function joinNames(names: string[], etAl: boolean, and: string, max: number): string {
  if (names.length === 0) return "";
  if (etAl || names.length > max) return `${names[0]} et al.`;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} ${and} ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, ${and} ${names[names.length - 1]}`;
}

/** The in-text form of a citation, or null for numbered styles and for a
 *  note of the writer's (which keep showing the footnote number).
 *  `fallback` names a source with no author. */
export function inText(style: CitationStyle, info: SourceInfo, narrative: boolean, fallback: string): string | null {
  if (!isAuthorDate(style) || info.note) return null;
  const year = info.year ?? "n.d.";
  const max = style === "apa" ? 2 : style === "mla" ? 2 : 3;
  const amp = style === "apa" ? "&" : "and";
  const who = joinNames(info.names, info.etAl, narrative ? "and" : amp, max) || (info.title ? shortTitle(info.title) : "") || fallback;
  switch (style) {
    case "apa":
      return narrative ? `${who} (${year})` : `(${who}, ${year})`;
    case "harvard":
    case "chicago":
      return narrative ? `${who} (${year})` : `(${who} ${year})`;
    case "mla":
      return narrative ? who : `(${who})`;
    default:
      return null;
  }
}


/** What makes two addresses the same source: scheme, "www.", a trailing
 *  slash, tracking parameters, case and doi.org don't matter; a fragment
 *  only does when it picks lines of code ("#L12-18"). */
export function sourceIdentity(address: string): string {
  // An archived copy is the page it is a copy of (format/archive.ts).
  let a = originalOf(address.trim().replace(/^<|>$/g, "")).replace(/[).,;]+$/, "");
  const doi = /^(?:https?:\/\/(?:dx\.)?doi\.org\/|doi:\s*)?(10\.\d{4,}\/\S+)$/i.exec(a);
  if (doi) return `doi:${doi[1].toLowerCase()}`;
  try {
    const u = new URL(a);
    for (const k of [...u.searchParams.keys()]) if (/^(?:utm_\w+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src)$/i.test(k)) u.searchParams.delete(k);
    const lines = /^#(?:L\d|lines-\d)/.test(u.hash) ? u.hash : "";
    a = `${u.hostname.replace(/^www\./, "")}${u.pathname.replace(/\/+$/, "")}${u.search}${lines}`;
  } catch {
    /* not an address: compared as written */
  }
  return a.toLowerCase();
}

// --------------------------------------------------- reference list entries
// One source's entry, written the same way by the app (as editor nodes) and
// the `simplesaurus` command (as Markdown):
//   Author (Year). *Title*. Site. <url> (accessed D Mon YYYY)

export interface Citation {
  title?: string;
  authors: string[];
  container?: string;
  publisher?: string;
  date?: string;
  url: string;
  doi?: string;
  /** What kind of record, for internal ones: "Jira issue", "Confluence page",
   *  "Organisation document". */
  kind?: string;
  /** The link's text, when it isn't the address itself (an organisation
   *  document's path in the library: org-cite.ts). */
  label?: string;
  /** The version cited, for a source pinned to one (an organisation
   *  document's commit): written in place of the "accessed" date. */
  version?: string;
  /** Where the details came from (the app's lookups). */
  source?: "citoid" | "page" | "none";
  /** "Accessed" date as written ("18 Nov 2026"); today if unset. */
  accessed?: string;
  // What an entry doesn't show, kept beside it for exports that write
  // sources as data (format/source-details.ts, format/csl.ts).
  /** The kind of work, as Zotero names it ("journalArticle", "book"). */
  type?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  isbn?: string;
  issn?: string;
  /** Where it was published ("Cambridge, MA"). */
  place?: string;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** A date as entries write it: "18 Nov 2026". */
export const dayMonthYear = (d = new Date()) => `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()}`;
export const monthName = (m: number) => MONTHS[m];

/** An entry's pieces in order: plain text, the title (italic) and the link. */
export type EntryPart = { text: string; title?: true; href?: string };

export function entryParts(given: Citation): EntryPart[] {
  const c = {
    ...given,
    authors: given.authors.map(plainName),
    publisher: given.publisher && plainName(given.publisher),
    container: given.container && plainName(given.container),
  };
  const out: EntryPart[] = [];
  const add = (text: string, extra: Omit<EntryPart, "text"> = {}) => text && out.push({ text, ...extra });
  const year = c.date?.match(/\d{4}/)?.[0];
  const who = referenceAuthors(c.authors) || c.publisher || repositoryOwner(c.url) || c.container || "";
  const title = () => {
    add(c.title!, { title: true });
    add(`${c.kind ? ` [${c.kind}]` : ""}. `);
  };
  // No author: the title takes its place, as in APA ("*Title*. (2026). Site.").
  const titleFirst = !who && !!c.title;
  if (titleFirst) title();
  if (who) add(`${who} `);
  add(year ? `(${year}). ` : who || titleFirst ? "(n.d.). " : "");
  if (c.title && !titleFirst) title();
  const site = c.container && c.container !== who ? c.container : c.publisher && c.publisher !== who ? c.publisher : !who ? siteName(c.url) : "";
  if (site) add(`${site}. `);
  const href = c.doi ? `https://doi.org/${c.doi}` : c.url;
  if (href) {
    add(c.label?.trim() || href, { href });
    add(c.version ? ` (version ${c.version})` : ` (accessed ${c.accessed?.trim() || dayMonthYear()})`);
  }
  return out;
}

/** The entry as Markdown, as it is kept in the file. A web address is
 *  written as itself (<https://…>); a link with other text, or to a
 *  document in the library, as [text](address). */
export const entryMarkdown = (c: Citation) =>
  entryParts(c)
    .map((p) =>
      p.title ? `*${p.text.replace(/\*/g, "\\*")}*`
      : p.href && p.text === p.href && /^[a-z][a-z0-9+.-]*:/i.test(p.href) ? `<${p.href}>`
      : p.href ? `[${p.text.replace(/[[\]\\]/g, "\\$&")}](${p.href})`
      : p.text,
    )
    .join("");

/** The fields of an entry written as entryParts writes them, from its text
 *  without marks, its title (the words in italics) and its own link; null
 *  when it has another shape (hand-written). */
export function entryFieldsOf(entry: { text: string; title: string; href: string; label: string }): Citation | null {
  const { title, href, label } = entry;
  const text = entry.text.trim();
  const accessed = /\(accessed ([^)]+)\)\s*$/.exec(text)?.[1];
  // A source pinned to a version (an organisation document) ends with it.
  const version = /\(version ([0-9a-f]{4,40})\)\s*$/.exec(text)?.[1];
  const url = href || /(https?:\/\/\S+|10\.\d{4,}\/\S+)/.exec(text)?.[1]?.replace(/[>.,;]+$/, "") || "";
  const yearM = /\((\d{4})[a-z]?\)|\((n\.d\.)\)/.exec(text);
  if (!yearM || !url) return null;
  const year = yearM[1] ?? "";
  const titleFirst = !!title && text.startsWith(title);
  const who = titleFirst ? "" : text.slice(0, yearM.index).trim();
  // After "(year). " and the title: an internal record's kind ("[Jira
  // issue]"), then the site, up to the address.
  let rest = text.slice(yearM.index + yearM[0].length).replace(/^\.\s*/, "");
  if (title && rest.startsWith(title)) rest = rest.slice(title.length);
  const kind = /^\s*\[([^\]]+)\]/.exec(rest)?.[1];
  if (kind) rest = rest.slice(rest.indexOf("]") + 1);
  rest = rest.replace(/^\.?\s*/, "");
  const shown = label && label !== url ? label : url;
  const atUrl = rest.indexOf(shown);
  const site = (atUrl > 0 ? rest.slice(0, atUrl) : "").replace(/\.\s*$/, "").trim();
  const doi = /^https:\/\/doi\.org\/(10\..+)$/.exec(url)?.[1];
  return {
    authors: who ? who.split(/,\s*&\s*|\s&\s|(?<=\.),\s+(?=[A-Z][^,]*,)/).map((a) => a.trim()).filter(Boolean) : [],
    date: year,
    ...(title ? { title } : {}),
    ...(site ? { container: site } : {}),
    url: doi ? "" : url,
    ...(doi ? { doi } : {}),
    ...(accessed ? { accessed } : {}),
    ...(kind ? { kind } : {}),
    ...(shown !== url ? { label: shown } : {}),
    ...(version ? { version } : {}),
    source: "none",
  };
}

/** A link in an entry: its words and where it goes. */
export interface EntryLink {
  text: string;
  href: string;
}

/** The links that are an entry's source, without a site's name that Markdown
 *  made a link of ("www.example.org", before the page's own address). Such a
 *  link counts only when the entry has no other. */
export function sourceLinks<T extends EntryLink>(links: T[]): T[] {
  const own = links.filter((l) => !/^www\.[^\s/]+\/?$/i.test(l.text.trim()));
  return own.length ? own : links;
}

/** The addresses an entry written in Markdown cites, its own first. */
export function entryAddresses(entry: string): string[] {
  const links = [...entry.matchAll(/\[((?:\\.|[^\]\\])*)\]\(((?:[^\s()]|\([^\s()]*\))+)\)|<([^>]+)>|(https?:\/\/\S+|10\.\d{4,}\/\S+)/g)].map((m) => {
    const href = (m[2] ?? m[3] ?? m[4]!).replace(/[).,;]+$/, "");
    return { text: m[1] ?? href, href };
  });
  return sourceLinks(links).map((l) => l.href);
}

/** Does an entry that links `urls` cite `address`? Archived copies don't count. */
export const citesAddress = (urls: string[], address: string) =>
  !!address.trim() && urls.some((u) => sourceIdentity(u) === sourceIdentity(address));

// --------------------------------------------------------------------- keys

/** A footnote key's base from a source's address: "valkey-docs", "doi". */
export function keyForUrl(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.replace(/^www\./, "").split(".").slice(0, -1).join("-");
    const last = u.pathname.split("/").filter(Boolean).pop() ?? "";
    // A DOI's last part is all its own ("science.aaz1776"): no file
    // extension to drop, or every Science paper would be "doi-science".
    const doi = /(^|\.)doi\.org$/.test(u.hostname);
    const slug = doi ? decodeURIComponent(last) : last.replace(/\.\w+$/, "");
    return slug && slug.length <= 24 ? `${host}-${slug}` : host;
  } catch {
    return url.startsWith("10.") ? "doi" : "ref";
  }
}

/** A key not yet `used`: base, base-2, base-3… */
export function freeKeyAmong(used: (key: string) => boolean, base: string): string {
  const clean = base.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "").slice(0, 40) || "ref";
  for (let n = 1; ; n++) {
    const key = n === 1 ? clean : `${clean}-${n}`;
    if (!used(key)) return key;
  }
}
