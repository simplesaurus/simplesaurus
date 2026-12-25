// Citations and sources as data, for Pandoc, Quarto, LaTeX and Zotero:
// [@key] in the text, and the sources as CSL JSON or a BibTeX file, in
// place of footnotes with written-out entries. The reader's own style then
// writes the citations and the list of references.
//
// The rules followed are Pandoc's manual, "Citations" and "Citation
// syntax" (checked 23 December 2026). The sources go in a file beside the
// Markdown, named in its front matter (`bibliography:`), or in the front
// matter itself (`references:`) for text that travels alone: pasted, or
// piped from the command.

import { isNote, plainName, repositoryOwner, splitAuthors, surname, type Citation } from "../citestyle";
import { mapProse } from "./prose";
import { readMeta, splitFrontMatter } from "./meta";
import { sourceDetails, sourceOf } from "./source-details";

export type CslName = { family: string; given: string } | { literal: string };
type CslDate = { "date-parts": number[][] };

/** One source, as CSL JSON has it (the fields Simplesaurus knows). */
export interface CslItem {
  id: string;
  type: string;
  title?: string;
  author?: CslName[];
  issued?: CslDate;
  accessed?: CslDate;
  "container-title"?: string;
  publisher?: string;
  "publisher-place"?: string;
  volume?: string;
  issue?: string;
  page?: string;
  genre?: string;
  version?: string;
  DOI?: string;
  URL?: string;
  ISBN?: string;
  ISSN?: string;
}

/** Zotero's kinds of work (what Citoid answers with) as CSL's. */
const CSL_TYPES: Record<string, string> = {
  journalArticle: "article-journal",
  magazineArticle: "article-magazine",
  newspaperArticle: "article-newspaper",
  preprint: "article",
  book: "book",
  bookSection: "chapter",
  conferencePaper: "paper-conference",
  report: "report",
  thesis: "thesis",
  webpage: "webpage",
  blogPost: "post-weblog",
  forumPost: "post",
  encyclopediaArticle: "entry-encyclopedia",
  dictionaryEntry: "entry-dictionary",
  computerProgram: "software",
  dataset: "dataset",
  patent: "patent",
  presentation: "speech",
  videoRecording: "motion_picture",
  film: "motion_picture",
  podcast: "broadcast",
  tvBroadcast: "broadcast",
  radioBroadcast: "broadcast",
  statute: "legislation",
  case: "legal_case",
  bill: "bill",
  standard: "standard",
};

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** A date as sources give it ("2024", "2024-03-01", "2017/06/12",
 *  "1 March 2024", "March 2024") as CSL's parts; null without a year. */
export function dateParts(date: string | undefined): CslDate | null {
  const text = (date ?? "").trim();
  const real = (y: number, m = 0, d = 0): CslDate => ({ "date-parts": [m >= 1 && m <= 12 ? (d >= 1 && d <= 31 ? [y, m, d] : [y, m]) : [y]] });
  const iso = /^(\d{4})(?:[-/](\d{1,2})(?:[-/](\d{1,2}))?)?(?!\d)/.exec(text);
  if (iso) return real(Number(iso[1]), Number(iso[2] ?? 0), Number(iso[3] ?? 0));
  const year = /\b(\d{4})\b/.exec(text)?.[1];
  if (!year) return null;
  const month = MONTHS.indexOf((/[a-z]{3,}/i.exec(text)?.[0] ?? "").slice(0, 3).toLowerCase()) + 1;
  return real(Number(year), month, Number(/\b(\d{1,2})(?:st|nd|rd|th)?\b/.exec(text)?.[1] ?? 0));
}

/** "Lovelace, Ada" and "Ada Lovelace" by their parts; an organisation whole. */
function cslName(name: string): CslName {
  const n = plainName(name).trim().replace(/\s+/g, " ");
  const comma = /^([^,]+),\s*([^,]+)$/.exec(n);
  if (comma) return { family: comma[1]!, given: comma[2]! };
  const family = surname(n);
  return family === n || !n.endsWith(family) ? { literal: n } : { family, given: n.slice(0, -family.length).trim() };
}

/** A source as CSL JSON. */
export function cslItem(id: string, c: Citation): CslItem {
  const type = (c.type && CSL_TYPES[c.type]) || (c.doi && c.container ? "article-journal" : c.url ? "webpage" : "document");
  const item: CslItem = { id, type };
  if (c.title) item.title = c.title;
  const owner = c.authors.length ? null : repositoryOwner(c.url);
  const names = splitAuthors(owner ? [owner] : c.authors).filter(Boolean);
  if (names.length) item.author = names.map(cslName);
  const issued = dateParts(c.date);
  if (issued) item.issued = issued;
  if (c.container) item["container-title"] = c.container;
  if (c.publisher) item.publisher = c.publisher;
  if (c.place) item["publisher-place"] = c.place;
  if (c.volume) item.volume = c.volume;
  if (c.issue) item.issue = c.issue;
  if (c.pages) item.page = c.pages.replace(/[–—]/g, "-");
  if (c.kind) item.genre = c.kind;
  if (c.version) item.version = c.version;
  if (c.isbn) item.ISBN = c.isbn;
  if (c.issn) item.ISSN = c.issn;
  if (c.doi) item.DOI = c.doi;
  // A link to a document in the library leads nowhere from another place.
  else if (/^https?:\/\//i.test(c.url)) item.URL = c.url;
  const accessed = dateParts(c.accessed);
  if (accessed && item.URL) item.accessed = accessed;
  return item;
}

// -------------------------------------------------------------------- keys

/** What Quarto takes for a reference to something in the document. */
const CROSS_REFERENCE = /^(?:fig|tbl|lst|tip|nte|wrn|imp|cau|thm|lem|cor|prp|cnj|def|exm|exr|sol|rem|alg|eq|sec)-/;

/** A name for each footnote key that Pandoc, Quarto and BibTeX all read as
 *  a citation's key. Most are kept as they are. */
export function citeKeys(keys: string[]): Map<string, string> {
  const out = new Map<string, string>();
  const used = new Set<string>();
  for (const key of keys) {
    // Letters, digits and _, with single : . + / - between them.
    const plain = key.replace(/[^\p{L}\p{N}_:.+/-]+/gu, "-").replace(/([:.+/-])[:.+/-]+/g, "$1").replace(/^[:.+/-]+|[:.+/-]+$/g, "") || "source";
    const base = CROSS_REFERENCE.test(plain) ? `source-${plain}` : plain;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    out.set(key, name);
  }
  return out;
}

// ------------------------------------------------------------------ BibTeX

/** CSL's kinds of work as BibTeX's. */
const BIB_TYPES: Record<string, string> = {
  "article-journal": "article",
  "article-magazine": "article",
  "article-newspaper": "article",
  book: "book",
  chapter: "incollection",
  "entry-encyclopedia": "incollection",
  "entry-dictionary": "incollection",
  "paper-conference": "inproceedings",
  report: "techreport",
  thesis: "phdthesis",
};

const TEX: Record<string, string> = { "\\": "\\textbackslash{}", "~": "\\textasciitilde{}", "^": "\\textasciicircum{}", "{": "\\{", "}": "\\}", "&": "\\&", "%": "\\%", $: "\\$", "#": "\\#", _: "\\_" };
const tex = (s: string) => s.replace(/[\\~^{}&%$#_]/g, (c) => TEX[c]!);
/** A title: words with capitals a style must not lower are in braces. */
const texTitle = (s: string) => s.split(/(\s+)/).map((w, i) => (/\p{Lu}/u.test(i ? w : w.slice(1)) ? `{${tex(w)}}` : tex(w))).join("");
/** An address: as it is, but for the braces that would end the field. */
const texUrl = (s: string) => s.replace(/[{}\\\s]/g, (c) => encodeURIComponent(c));

/** The first line of a .bib file written here, by which a later export
 *  knows it may be replaced (save_export in lib.rs reads it). */
export const BIB_MARK = "% Written by Simplesaurus: the next export replaces this file.";

/** Sources as a BibTeX file (.bib), which LaTeX, Quarto, Pandoc, Zotero and
 *  JabRef read. */
export function bibtex(items: CslItem[]): string {
  const entries = items.map((x) => {
    const type = BIB_TYPES[x.type] ?? "misc";
    const fields: [string, string][] = [];
    const add = (name: string, value: string | undefined) => value && fields.push([name, value]);
    add("author", x.author?.map((a) => ("literal" in a ? `{${tex(a.literal)}}` : `${tex(a.family)}, ${tex(a.given)}`)).join(" and "));
    add("title", x.title && texTitle(x.title));
    const held = x["container-title"] && tex(x["container-title"]);
    add(type === "article" ? "journal" : type === "incollection" || type === "inproceedings" ? "booktitle" : type === "misc" ? "howpublished" : "series", held);
    add(type === "techreport" ? "institution" : type === "phdthesis" ? "school" : "publisher", x.publisher && tex(x.publisher));
    add("address", x["publisher-place"] && tex(x["publisher-place"]));
    const [year, month] = x.issued?.["date-parts"][0] ?? [];
    add("year", year === undefined ? undefined : String(year));
    add("month", month === undefined ? undefined : String(month));
    add("volume", x.volume && tex(x.volume));
    add("number", x.issue && tex(x.issue));
    add("pages", x.page && tex(x.page.replace(/(\d)-(?=\d)/g, "$1--")));
    add("isbn", x.ISBN && tex(x.ISBN));
    add("issn", x.ISSN && tex(x.ISSN));
    add("doi", x.DOI && texUrl(x.DOI));
    add("url", x.URL && texUrl(x.URL));
    const seen = x.accessed?.["date-parts"][0];
    add("urldate", seen?.map((n, i) => String(n).padStart(i ? 2 : 4, "0")).join("-"));
    add("note", [x.genre, x.version && `version ${x.version}`].filter(Boolean).map((s) => tex(s as string)).join(", "));
    return `@${type}{${x.id},\n${fields.map(([k, v]) => `  ${k} = {${v}}`).join(",\n")}\n}`;
  });
  return `${BIB_MARK}\n\n${entries.join("\n\n")}\n`;
}

/** Sources as a CSL JSON file. */
export const cslJson = (items: CslItem[]): string => `${JSON.stringify(items, null, 2)}\n`;

// ------------------------------------------------------------ front matter

/** Text as Pandoc reads it in front matter, where every string is
 *  Markdown: nothing in it may be taken for emphasis, a link or a list. */
const plainInYaml = (s: string) =>
  s
    .replace(/[\\`*_[\]{}$@^~<>#|]/g, "\\$&")
    .replace(/--/g, "\\-\\-")
    .replace(/\.\.\./g, "\\.\\.\\.")
    .replace(/^(\()/, "\\$1")
    .replace(/^(\w+)([.)])(?=\s)/, "$1\\$2")
    .replace(/^([-+:])(?=\s)/, "\\$1");

function yamlItem(x: CslItem): string {
  const safe = (v: unknown, key = ""): unknown =>
    typeof v === "string" ? (key === "id" || key === "type" ? v : plainInYaml(v))
    : Array.isArray(v) ? v.map((y) => safe(y))
    : typeof v === "object" && v !== null ? Object.fromEntries(Object.entries(v).map(([k, y]) => [k, safe(y, k)]))
    : v;
  // (JSON is YAML too: one source a line.)
  return `  - ${JSON.stringify(safe(x))}`;
}

/** `md` with these lines added to its front matter (made if it has none).
 *  A field it has already is the writer's and stays. */
function addFrontMatter(md: string, fields: { key: string; text: string }[]): string {
  const { front, body } = splitFrontMatter(md);
  const has = (key: string) => new RegExp(`^${key}[ \\t]*:`, "m").test(front);
  const lines = fields.filter((f) => !has(f.key)).map((f) => f.text);
  if (!lines.length) return md;
  if (!front) return `---\n${lines.join("\n")}\n---\n\n${md.replace(/^\n+/, "")}`;
  const end = front.lastIndexOf("\n") + 1;
  return `${front.slice(0, end)}${lines.join("\n")}\n${front.slice(end)}${body}`;
}

/** The front matter with `file` among its bibliographies: beside those the
 *  writer lists already. */
function addBibliography(md: string, file: string): string {
  const name = JSON.stringify(file);
  const { front, body } = splitFrontMatter(md);
  const m = /^bibliography[ \t]*:[ \t]*(.*)$/m.exec(front);
  if (!m) return addFrontMatter(md, [{ key: "bibliography", text: `bibliography: ${name}` }]);
  const value = m[1]!.trim();
  const line =
    value === "" ? `bibliography:\n  - ${name}`
    : value.startsWith("[") ? `bibliography: ${value.replace(/\s*\]\s*$/, `, ${name}]`)}`
    : `bibliography: [${value}, ${name}]`;
  // (A list of its own keeps its indent: YAML wants every item at one.)
  const indent = value === "" ? /^([ \t]*)-/.exec(front.slice(m.index + m[0].length + 1))?.[1] : undefined;
  return front.slice(0, m.index) + (indent === undefined ? line : `bibliography:\n${indent}- ${name}`) + front.slice(m.index + m[0].length) + body;
}

// ------------------------------------------------------------ the document

/** The document's sources, by footnote key: every entry that isn't a note
 *  of the writer's, in the order listed; and the text without them. (By
 *  whole lines: an entry can have code in it, a file's fingerprint.) */
function takeSources(md: string): { sources: Map<string, Citation>; rest: string } {
  const details = sourceDetails(readMeta(md, "sources"));
  const sources = new Map<string, Citation>();
  const rest: string[] = [];
  let fence: string | null = null;
  for (const line of md.split("\n")) {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark && fence === null) fence = mark[1]!;
    else if (mark && fence !== null && mark[1]!.startsWith(fence) && !mark[2]!.trim()) fence = null;
    const m = fence === null ? /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(line) : null;
    if (m?.[2]?.trim() && !isNote(m[2])) sources.set(m[1]!, sourceOf(m[2], details));
    else rest.push(line);
  }
  return { sources, rest: rest.join("\n") };
}

export interface Cited {
  md: string;
  items: CslItem[];
}

const CITED = /([^\s([]?)((?:\[\^[^\]\s]+\](?:<!--cite: narrative-->)?)+)(?!:)/g;

/** `md` with its citations as Pandoc writes them: [@key], [@a; @b] for
 *  several together, @key where the author is part of the sentence. Notes
 *  of the writer's stay footnotes. The entries go: their sources are
 *  `items`, named in the front matter: the file `file` beside this one, or
 *  (null) written there whole. */
export function pandocCitations(md: string, file: string | null): Cited {
  const { sources, rest: text } = takeSources(md);
  if (!sources.size) return { md, items: [] };
  const names = citeKeys([...sources.keys()]);
  const items = [...sources].map(([key, c]) => cslItem(names.get(key)!, c));
  const cited = new Set<string>();
  let out = mapProse(text, (t) =>
    t.replace(CITED, (whole, before: string, run: string) => {
      const parts: string[] = [];
      let together: string[] = [];
      const close = () => {
        if (together.length) parts.push(`[${together.map((k) => `@${k}`).join("; ")}]`);
        together = [];
      };
      for (const m of run.matchAll(/\[\^([^\]\s]+)\](<!--cite: narrative-->)?/g)) {
        const name = names.get(m[1]!);
        if (!name) {
          close();
          parts.push(m[0]);
          continue;
        }
        cited.add(name);
        if (m[2]) {
          close();
          parts.push(`@${name}`);
        } else together.push(name);
      }
      close();
      if (parts.join("") === run) return whole;
      // A footnote's mark that stays is against the word, as it was.
      return before + parts.map((p, i) => (p.startsWith("[^") || (i === 0 && !before) ? p : ` ${p}`)).join("");
    }),
  );
  const rest = items.filter((x) => !cited.has(x.id)).map((x) => `@${x.id}`);
  out = addFrontMatter(out.replace(/\n{3,}/g, "\n\n"), [
    ...(file === null ? [{ key: "references", text: `references:\n${items.map(yamlItem).join("\n")}` }] : []),
    // Listed though nothing cites them, as the document lists them.
    ...(rest.length ? [{ key: "nocite", text: `nocite: ${JSON.stringify(rest.join(", "))}` }] : []),
    { key: "reference-section-title", text: "reference-section-title: References" },
  ]);
  return { md: file === null ? out : addBibliography(out, file), items };
}
