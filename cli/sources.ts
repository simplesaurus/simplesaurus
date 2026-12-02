// Sources an agent has read, so citations rest on text that was really in
// its context.
//
// `simplesaurus source add` fetches a source and keeps its readable text in a
// local cache. `simplesaurus source read` prints that text, in pages, with the
// parts of a *receipt* spread through it at intervals. `simplesaurus cite`
// requires the complete receipt (proof that every page was output to the
// reader) and a verbatim quote from the text (proof the claim is grounded in
// it). The receipt depends on a random salt kept in the cache, so it can't
// be computed from the text alone.
//
// This keeps honest agents honest; it is not a security boundary.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { cacheRoot } from "./paths";
import type { Citation } from "./core";
import type { CodeRef } from "./code-source";
import type { OrgVersion } from "../src/org-cite";

export interface Source {
  id: string;
  url: string;
  title: string;
  text: string;
  fetched: string;
  citation: Citation;
  salt: string;
  /** Set once a citation has presented the full receipt. */
  verified?: boolean;
  /** An internal record (Jira, Confluence, a private page): its text was
   *  given, not fetched, and its address is never sent to any service. */
  private?: boolean;
  /** Images on the page, numbered as their ⟦image N⟧ markers in the text. */
  images?: SourceImage[];
  /** Documents it was added for or cited in (for `source list --doc`). */
  docs?: string[];
  /** Lines of a file in a git repository: text is line-numbered. */
  code?: CodeRef & { entry: string };
  /** A document in the organisation's shared folder, at one version: its
   *  entry links to it relative to the citing document (org-cite.ts). */
  org?: OrgVersion;
  /** Its reference entry, when it has no address to make one from (a PDF
   *  on this computer). */
  entry?: string;
}

/** Characters per page: well under what agent tools truncate. */
export const PAGE = 12000;

export const cacheDir = () => path.join(cacheRoot({ platform: process.platform, env: process.env, home: os.homedir() }), "simplesaurus", "sources");

export function saveSource(s: Source) {
  // Sources' text is kept for this person alone: private ones (a Jira
  // issue, an internal page) are here because they must go nowhere else.
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `${s.id}.json`);
  fs.writeFileSync(file, JSON.stringify(s, null, 1), { mode: 0o600 });
  // (A folder or file from before this had the usual modes.)
  try {
    fs.chmodSync(dir, 0o700);
    fs.chmodSync(file, 0o600);
  } catch {
    /* not a system with modes */
  }
}

export function loadSource(id: string): Source | null {
  try {
    return JSON.parse(fs.readFileSync(path.join(cacheDir(), `${id.replace(/[^\w-]/g, "")}.json`), "utf8"));
  } catch {
    return null;
  }
}

export function listSources(): Source[] {
  try {
    return fs
      .readdirSync(cacheDir())
      .filter((f) => f.endsWith(".json"))
      .map((f) => loadSource(f.replace(/\.json$/, "")))
      .filter((s): s is Source => !!s)
      .sort((a, b) => b.fetched.localeCompare(a.fetched));
  } catch {
    return [];
  }
}

export function addSourceFrom(url: string, title: string, text: string, citation: Citation): Source {
  return { id: sourceId(url, text), url, title, text, fetched: new Date().toISOString(), citation, salt: crypto.randomBytes(16).toString("hex") };
}

export function sourceId(url: string, text: string): string {
  let base = "source";
  try {
    const u = new URL(url);
    base = [u.hostname.replace(/^www\./, "").split(".")[0], u.pathname.split("/").filter(Boolean).pop()?.replace(/\.\w+$/, "")]
      .filter(Boolean)
      .join("-");
  } catch {
    base = path.basename(url).replace(/\.\w+$/, "");
  }
  base = base.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 32) || "source";
  return `${base}-${crypto.createHash("sha256").update(text).digest("hex").slice(0, 4)}`;
}

// ---------------------------------------------------------------- pages

/** Split the text into pages at paragraph boundaries, or at line
 *  boundaries for code (which has no blank-line paragraphs). */
export function pages(text: string, code = false): string[] {
  if (code) {
    const out: string[] = [];
    let cur: string[] = [];
    let size = 0;
    for (const line of text.split("\n")) {
      if (cur.length && size + line.length + 1 > PAGE) {
        out.push(cur.join("\n"));
        cur = [];
        size = 0;
      }
      cur.push(line);
      size += line.length + 1;
    }
    out.push(cur.join("\n"));
    return out;
  }
  const out: string[] = [];
  let cur = "";
  for (const para of text.split(/\n{2,}/)) {
    if (cur && cur.length + para.length + 2 > PAGE) {
      out.push(cur);
      cur = "";
    }
    // A single paragraph longer than a page is cut at a sentence end.
    let p = para;
    while (p.length > PAGE) {
      const cut = p.lastIndexOf(". ", PAGE) > PAGE / 2 ? p.lastIndexOf(". ", PAGE) + 1 : PAGE;
      out.push((cur ? cur + "\n\n" : "") + p.slice(0, cut));
      cur = "";
      p = p.slice(cut).trimStart();
    }
    cur = cur ? `${cur}\n\n${p}` : p;
  }
  if (cur || out.length === 0) out.push(cur);
  return out;
}

/** The receipt's parts: two per page (at least four), each 4 hex digits. */
export const sourcePages = (s: Source) => pages(s.text, !!s.code);

export function receiptParts(s: Source): string[] {
  const n = Math.max(4, sourcePages(s).length * 2);
  const h = crypto.createHash("sha256").update(`${s.salt}\n${s.id}\n${s.text}`).digest("hex");
  const more = crypto.createHash("sha256").update(h).digest("hex");
  const hex = (h + more).repeat(Math.ceil((n * 4) / 128));
  return Array.from({ length: n }, (_, i) => hex.slice(i * 4, i * 4 + 4));
}

export const fullReceipt = (s: Source) => receiptParts(s).join("-");

/** Page `i` (0-based) with its receipt parts spread through it: after
 *  evenly spaced paragraphs, the last at the very end, none at the start. */
export function renderPage(s: Source, i: number): string {
  const all = sourcePages(s);
  const parts = receiptParts(s);
  const perPage = parts.length / all.length;
  const first = Math.round(i * perPage);
  const mine = parts.slice(first, Math.round((i + 1) * perPage));
  // Units the parts go between: paragraphs, or for code, lines.
  const sep = s.code ? "\n" : "\n\n";
  const paras = s.code ? all[i].split("\n") : all[i].split(/\n{2,}/);
  const after = new Map<number, string[]>();
  mine.forEach((part, k) => {
    const idx = Math.max(0, Math.ceil(((k + 1) * paras.length) / mine.length) - 1);
    after.set(idx, [...(after.get(idx) ?? []), `⟦receipt part ${first + k + 1} of ${parts.length}: ${part}⟧`]);
  });
  const body = paras.flatMap((p, idx) => [p, ...(after.get(idx) ?? [])]).join(sep);
  return [
    `SOURCE ${s.id} · ${s.title} · ${s.url}`,
    `Page ${i + 1} of ${all.length}`,
    "",
    body,
    "",
    i + 1 < all.length
      ? `End of page ${i + 1} of ${all.length}. Read the next one: simplesaurus source read ${s.id} --page ${i + 2}`
      : `End of the source. The receipt is all ${parts.length} parts in order, joined by "-".`,
  ].join("\n");
}

// ----------------------------------------------------------- verification

const fold = (t: string) =>
  t
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, "-")
    .replace(/…/g, "...")
    .replace(/\s+/g, " ")
    .trim();

export function checkReceipt(s: Source, given: string | undefined): string | null {
  if (!given) return `cite needs --receipt: read the whole source first (simplesaurus source read ${s.id}), and join every receipt part in order`;
  const want = receiptParts(s);
  const got = given.toLowerCase().replace(/[^0-9a-f]/g, "").match(/.{1,4}/g) ?? [];
  if (got.length === want.length && got.every((g, i) => g === want[i])) return null;
  return `that receipt doesn't match ${s.id}: it has ${want.length} parts spread across ${sourcePages(s).length} page(s). Read every page (simplesaurus source read ${s.id} --page N) and join all the parts in order`;
}

/** The quote must appear in the source (ignoring case, spacing and quote
 *  styles) and say enough to support a claim. */
/** Line numbers shown with code ("  120│ "), dropped before comparing. */
const unnumber = (t: string) => t.replace(/^[ \t]*\d+│ ?/gm, "");

export function checkQuote(s: Source, quote: string | undefined): string | null {
  if (!quote) return 'cite needs --quote "…": a passage copied word for word from the source that supports the claim';
  const q = fold(s.code ? unnumber(quote) : quote);
  if (s.code) {
    // Code lines are short: ask for a meaningful fragment rather than words.
    // A whole line of the source is always enough (a row of data, "279
    // Medium", is a complete statement on its own).
    const wholeLine = q.replace(/\s/g, "").length >= 3 && unnumber(s.text).split("\n").some((l) => fold(l) === q);
    if (!wholeLine && q.replace(/\s/g, "").length < 12) return "the quote is too short: copy a whole line, or at least a full statement or comment";
  } else if (q.split(" ").length < 6) return "the quote is too short to support a claim: copy at least six words from the source";
  if (!fold(s.code ? unnumber(s.text) : s.text).includes(q)) return `that quote isn't in ${s.id}. Copy it exactly from the source text (simplesaurus source read ${s.id})`;
  return null;
}

// ------------------------------------------------------------ extraction

// The extractor is shared with the app (the source panel reads pages too).
export { htmlToText, imageUrl, type SourceImage } from "../src/extract";
import type { SourceImage } from "../src/extract";
