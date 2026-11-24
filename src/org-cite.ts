// A document in the organisation's shared folder, cited as a source: one
// version of it (a commit of the folder's history), with an entry that links
// to it by an ordinary relative Markdown link, so it opens in Obsidian and
// the link rewriter (cli/links.ts, src-tauri/src/links.rs) keeps it right
// when either document moves. Shared by the citation window and the
// `simplesaurus` command, so both write the same entry.

import type { Citation } from "./citestyle";
import { cleanMarkdown, withoutFrontMatter } from "./format/meta";

export const ORG_KIND = "Organisation document";

/** The version of an organisation document being cited. */
export interface OrgVersion {
  /** Its path in the library ("Acme/plan.md"). */
  id: string;
  /** The commit of the folder's history that made this version. */
  commit: string;
  /** Who made that version (the commit's author: a member's name). */
  author: string;
  /** When, in milliseconds since 1970. */
  time: number;
  /** Its title in that version. */
  title: string;
}

/** A link from document `from` to document `to` (library paths), relative
 *  to `from`'s folder, each part percent-encoded as Obsidian writes it. */
export function relativeHref(from: string, to: string): string {
  const here = from.split("/").slice(0, -1);
  const there = to.split("/");
  let same = 0;
  while (same < here.length && same < there.length - 1 && here[same] === there[same]) same++;
  return [...here.slice(same).map(() => ".."), ...there.slice(same).map(encodeURIComponent)].join("/");
}

/** The entry's details for version `v`, cited from document `citing`:
 *  "Lovelace, A. (2025). *Launch plan* [Organisation document].
 *  [Acme/plan.md](../Acme/plan.md) (version 3f2a1c9)". */
export function orgCitation(v: OrgVersion, citing: string): Citation {
  return {
    authors: v.author.trim() ? [v.author.trim()] : [],
    date: String(new Date(v.time).getFullYear()),
    title: v.title,
    url: relativeHref(citing, v.id),
    label: v.id,
    kind: ORG_KIND,
    version: v.commit.slice(0, 7),
    source: "none",
  };
}

/** A version's text as a source: without Simplesaurus's hidden blocks,
 *  notes and suggestions, and front matter (as Markdown export leaves it). */
export const orgText = (md: string): string => withoutFrontMatter(cleanMarkdown(md)).trim();

/** The organisation's documents the citation window offers: those in
 *  `folder` matching `query` (title or path), newest first, never the
 *  citing document itself. */
export function orgDocChoices<D extends { id: string; title: string; modified: number }>(docs: D[], folder: string, query: string, citing: string | null): D[] {
  const q = query.trim().toLowerCase();
  return docs
    .filter((d) => d.id.startsWith(`${folder}/`) && d.id !== citing)
    .filter((d) => !q || d.title.toLowerCase().includes(q) || d.id.toLowerCase().includes(q))
    .sort((a, b) => b.modified - a.modified);
}
