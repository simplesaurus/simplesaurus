// Citation styles: how a citation reads in the text (in the editor and in
// exports). Files only ever contain the footnote marker, e.g. [^smith].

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
}

/** A site's name from its address, for works with no author or site name. */
export function siteName(url: string | undefined): string {
  try {
    return new URL(url ?? "").host.replace(/^www\./, "");
  } catch {
    return "";
  }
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
  head = head.replace(/\*/g, "");
  if (!head || /^<?https?:/.test(head) || head.length > 120) return { names: [], etAl: false, year };

  const etAl = /\bet al\.?$/i.test(head);
  head = head.replace(/,?\s*et al\.?$/i, "");
  // "Lovelace, A., Babbage, C., & Smith, D." -> person tokens with initials
  const people = [...head.matchAll(/([^,&]+?),\s*((?:[A-Z][a-z]?\.?[\s-]?)+)(?=,|\s*&|$)/g)].map((m) => m[1].replace(/^\s*(&|and)\s+/, "").trim());
  const names = people.length ? people : head.split(/\s*(?:,\s*&|&|,\s+and\s+|\s+and\s+|;)\s*/).filter(Boolean).map(surname);
  return { names, etAl, year };
}

/** Read every entry, then tell apart works by the same author(s) in the
 *  same year with letters (2026a, 2026b), as APA, Harvard and Chicago do,
 *  in order of first citation. `order` lists keys by first citation. */
export function sourceInfos(entries: Map<string, string>, order: string[]): Map<string, SourceInfo> {
  const infos = new Map<string, SourceInfo>();
  const keys = [...order.filter((k) => entries.has(k)), ...[...entries.keys()].filter((k) => !order.includes(k))];
  for (const k of keys) infos.set(k, sourceInfo(entries.get(k) ?? ""));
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

/** The in-text form of a citation, or null for numbered styles (which keep
 *  showing the footnote number). `fallback` names a source with no author. */
export function inText(style: CitationStyle, info: SourceInfo, narrative: boolean, fallback: string): string | null {
  if (!isAuthorDate(style)) return null;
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
  let a = address.trim().replace(/^<|>$/g, "").replace(/[).,;]+$/, "");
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
