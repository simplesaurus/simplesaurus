// Links between documents kept working when documents' paths change (a move,
// a folder renamed, a new title renaming the file), in Obsidian's formats:
// [[Name]], [[folder/Name|shown]], [[Name#Heading]], ![[Name]], and
// Markdown links [text](relative/Name.md#Heading). The app's copy is
// src-tauri/src/links.rs; both run tests/link-vectors.json. The rules are in
// MAINTENANCE.md ("Links between documents").

import fs from "node:fs";
import path from "node:path";
import { Changed, writeWhole } from "./files";
import { titleOf } from "./core";

// ------------------------------------------------------------- the text

/** Where links may be: the text outside fenced code, code spans and HTML
 *  comments (the app's hidden blocks, notes), as [start, end) ranges. */
export function openRanges(text: string): [number, number][] {
  const open: [number, number][] = [];
  let fence: { ch: string; len: number } | null = null;
  let comment = false;
  let at = 0;
  while (at < text.length) {
    const nl = text.indexOf("\n", at);
    const end = nl < 0 ? text.length : nl + 1;
    const line = text.slice(at, nl < 0 ? text.length : nl);
    if (fence) {
      const m = /^ {0,3}(`+|~+)[ \t]*$/.exec(line);
      if (m && m[1][0] === fence.ch && m[1].length >= fence.len) fence = null;
      at = end;
      continue;
    }
    if (!comment) {
      const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
        fence = { ch: m[1][0], len: m[1].length };
        at = end;
        continue;
      }
    }
    // Within the line: comments (which may run on) and code spans.
    let i = at;
    let from = at;
    const lineEnd = at + line.length;
    while (i < lineEnd) {
      if (comment) {
        const close = text.indexOf("-->", i);
        if (close < 0 || close >= lineEnd) {
          i = lineEnd;
        } else {
          i = close + 3;
          comment = false;
          from = i;
        }
        continue;
      }
      if (text.startsWith("<!--", i)) {
        if (i > from) open.push([from, i]);
        comment = true;
        i += 4;
        continue;
      }
      if (text[i] === "`") {
        let n = 0;
        while (text[i + n] === "`") n++;
        let j = i + n;
        let close = -1;
        while (j < lineEnd) {
          if (text[j] === "`") {
            let k = 0;
            while (text[j + k] === "`") k++;
            if (k === n) {
              close = j;
              break;
            }
            j += k;
          } else j++;
        }
        if (close < 0) {
          i += n;
          continue;
        }
        if (i > from) open.push([from, i]);
        i = close + n;
        from = i;
        continue;
      }
      i++;
    }
    if (!comment && lineEnd > from) open.push([from, end]);
    at = end;
  }
  return open;
}

const LINK = /(!?)\[\[([^[\]|#\n]*)(#[^[\]|\n]*)?(\|[^[\]\n]*)?\]\]|(!?)\[([^[\]\n]*)\]\((?:<([^<>\n]*)>|([^()<>\s]+))((?:[ \t]+"[^"\n]*")?)\)/g;

// ---------------------------------------------------------- resolving

type Style = "name" | "root" | "relative";

const lower = (s: string) => s.toLowerCase();
const folderOf = (id: string) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");
const stemOf = (id: string) => id.slice(id.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const withoutMd = (id: string) => id.replace(/\.md$/i, "");

/** A library's ids, looked up the ways links name documents. */
class Ids {
  private byLower = new Map<string, string>();
  private byStem = new Map<string, string[]>();
  constructor(ids: Iterable<string>) {
    for (const id of ids) {
      this.byLower.set(lower(id), id);
      const s = lower(stemOf(id));
      this.byStem.set(s, [...(this.byStem.get(s) ?? []), id]);
    }
  }
  /** By file name anywhere: the only one, else the only one in `folder`. */
  name(stem: string, folder: string): string | null {
    const all = this.byStem.get(lower(stem)) ?? [];
    if (all.length === 1) return all[0];
    const here = all.filter((id) => lower(folderOf(id)) === lower(folder));
    return here.length === 1 ? here[0] : null;
  }
  /** By its path from the library's folder (without .md). */
  root(p: string): string | null {
    return this.byLower.get(lower(`${p}.md`)) ?? null;
  }
  /** By the end of its path ("b/plan" finds "a/b/plan"), when only one ends so. */
  suffix(p: string): string | null {
    const end = lower(`/${p}.md`);
    const found = [...this.byLower.values()].filter((id) => lower(id).endsWith(end));
    return found.length === 1 ? found[0] : null;
  }
  /** By a path relative to `folder`. */
  relative(folder: string, p: string): string | null {
    const joined = joinPath(folder, p);
    return joined === null ? null : this.root(joined);
  }
}

/** `p` taken from `folder`, ".." and "." resolved; null if it leaves the library. */
function joinPath(folder: string, p: string): string | null {
  const parts = folder ? folder.split("/") : [];
  for (const part of p.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (!parts.length) return null;
      parts.pop();
    } else parts.push(part);
  }
  return parts.join("/");
}

/** `to` relative to `folder`. */
function relativePath(folder: string, to: string): string {
  const a = folder ? folder.split("/") : [];
  const b = to.split("/");
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
  return [...Array(a.length - i).fill(".."), ...b.slice(i)].join("/");
}

/** How a wikilink's target finds its document, and which it finds. */
function wikiTarget(t: string, folder: string, ids: Ids): [Style, string | null] {
  if (!t.includes("/")) return ["name", ids.name(t, folder)];
  if (t.startsWith("./") || t.startsWith("../")) return ["relative", ids.relative(folder, t)];
  return ["root", ids.root(t) ?? ids.suffix(t)];
}

/** How a Markdown link's path (decoded, without .md) finds its document. */
function markdownTarget(p: string, folder: string, ids: Ids): [Style, string | null] {
  const rel = ids.relative(folder, p);
  if (rel) return ["relative", rel];
  if (!p.includes("/")) return ["name", ids.name(p, folder)];
  return ["root", ids.root(p)];
}

/** The same link found the same way: what it finds now. */
function findAgain(style: Style, p: string, folder: string, ids: Ids, wiki: boolean): string | null {
  if (style === "name") return ids.name(p, folder);
  if (style === "relative") return ids.relative(folder, p);
  return wiki ? (ids.root(p) ?? ids.suffix(p)) : ids.root(p);
}

function decode(p: string): string | null {
  try {
    return decodeURIComponent(p);
  } catch {
    return null;
  }
}

/** `p` encoded as a link that encoded the characters in `encoded` did. */
function encode(p: string, encoded: Set<string>): string {
  let out = "";
  for (const c of p) {
    if (c === " " || c === "%" || c === "(" || c === ")" || c === "<" || c === ">" || encoded.has(c)) {
      for (const b of Buffer.from(c, "utf8")) out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
    } else out += c;
  }
  return out;
}

/** The characters a link's destination has percent-encoded. */
function encodedChars(dest: string): Set<string> {
  const out = new Set<string>();
  for (const m of dest.matchAll(/(?:%[0-9A-Fa-f]{2})+/g)) {
    const d = decode(m[0]);
    if (d) for (const c of d) out.add(c);
  }
  return out;
}

/** Titles that documents had before a change, in lower case, to each
 *  one's id then: a wikilink written with a title ("[[The plan]]", which
 *  no file is named) is found by it when the app follows it, and when that
 *  title changes it is rewritten by file name, showing what it said, so it
 *  goes on finding the document (links.rs `Titles`). */
export type Titles = Map<string, string>;
const NO_TITLES: Titles = new Map();
/** `Titles` for one document whose title was `title` (null: it had none). */
export const titled = (title: string | null, id: string): Titles => (title?.trim() ? new Map([[lower(title.trim()), id]]) : NO_TITLES);

/**
 * `text`, the document that was `doc`, with its links to documents whose
 * ids changed (`moves`: old id -> new id) rewritten, and its own relative
 * links recomputed if it moved itself. `ids`: every document's id before
 * the change. A link that finds the same document afterwards, the same way,
 * is left exactly as it is.
 */
export function relink(text: string, doc: string, moves: Map<string, string>, ids: string[], anchors?: { doc: string; names: Map<string, string> }, titles: Titles = NO_TITLES): string {
  // `anchors`: headings of one document (its id after the moves) whose link
  // names changed, old to new: "#old" on a link to it becomes "#new".
  const named = (target: string, frag: string): string | null => {
    if (!anchors || target !== anchors.doc || frag.length < 2) return null;
    let name = frag.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {}
    const to = anchors.names.get(name.toLowerCase());
    return to ? `#${to}` : null;
  };
  const before = new Ids(ids);
  const after = new Ids(ids.map((id) => moves.get(id) ?? id));
  const fromBefore = folderOf(doc);
  const fromAfter = folderOf(moves.get(doc) ?? doc);
  const moved = (id: string) => moves.get(id) ?? id;

  // Where the stretch of text being rewritten starts in `text`.
  let base = 0;
  // Whether the link at `offset` of that stretch is in a table's row: a
  // "|" added there would end its cell.
  const inRow = (offset: number) => text.slice(0, base + offset).split("\n").pop()!.trimStart().startsWith("|");
  const rewrite = (all: string, ...g: (string | number | undefined)[]): string => {
    if (g[1] !== undefined) {
      // A wikilink.
      const [bang, raw, frag = "", alias = ""] = g as string[];
      const t = raw.trim();
      if (!t || /^fig:/i.test(t)) return all;
      const md = /\.md$/i.test(t);
      const p = withoutMd(t);
      const [style, was] = wikiTarget(p, fromBefore, before);
      if (!was) {
        // No file has that name: the title a document had, if it changed.
        const old = p.includes("/") ? undefined : titles.get(lower(p.trim()));
        if (old === undefined) return all;
        const target = moved(old);
        const r = relativePath(fromAfter, withoutMd(target));
        const out = [stemOf(target), withoutMd(target)].find((w) => wikiTarget(w, fromAfter, after)[1] === target) ?? (r.startsWith("../") ? r : `./${r}`);
        // What it said is kept as what it shows (not in a table's row,
        // where the file's name is shown).
        const offset = g[g.length - 2] as number;
        return `${bang}[[${out}${frag}${alias || (inRow(offset) ? "" : `|${t}`)}]]`;
      }
      const target = moved(was);
      if (findAgain(style, p, fromAfter, after, true) === target) return all;
      // Written the way it was (a name, a relative path, a path from the
      // library's folder) where that finds the document from here; where it
      // would find another (a name two documents now share, the nearer one
      // winning), as a relative path, which finds only the one.
      const r = relativePath(fromAfter, withoutMd(target));
      const relative = r.startsWith("../") ? r : `./${r}`;
      const ways = style === "name" ? [stemOf(target), withoutMd(target)] : style === "relative" ? [relative] : [withoutMd(target)];
      const out = ways.find((w) => wikiTarget(w, fromAfter, after)[1] === target) ?? relative;
      return `${bang}[[${out}${md ? ".md" : ""}${frag}${alias}]]`;
    }
    // A Markdown link.
    const [, , , , bang, label, angle, bare, title] = g as string[];
    const dest = angle ?? bare;
    const hash = dest.indexOf("#");
    const rawPath = hash < 0 ? dest : dest.slice(0, hash);
    const frag = hash < 0 ? "" : dest.slice(hash);
    if (!rawPath || /^[a-z][a-z0-9+.-]*:/i.test(rawPath) || rawPath.startsWith("/")) return all;
    const decoded = decode(rawPath);
    if (!decoded || !/\.md$/i.test(decoded)) return all;
    const p = withoutMd(decoded);
    const [style, was] = markdownTarget(p, fromBefore, before);
    if (!was) return all;
    const target = moved(was);
    const newFrag = named(target, frag);
    // Left alone when it finds its document the way it did, and read as a
    // link is read (a path relative to this folder first) it finds it too;
    // then only a heading's changed link name is rewritten. (Without the
    // second check, a path from the library's folder was left as it was
    // when a document had moved to that same path under this folder, and
    // the link then went to that one.)
    const reads = (to: string) => markdownTarget(withoutMd(to), fromAfter, after)[1];
    if (findAgain(style, p, fromAfter, after, false) === target && reads(decoded) === target) {
      if (!newFrag) return all;
      return `${bang}[${label}](${angle !== undefined ? `<${rawPath}${newFrag}>` : `${rawPath}${newFrag}`}${title ?? ""})`;
    }
    const frag2 = newFrag ?? frag;
    let relative = relativePath(fromAfter, target);
    if (decoded.startsWith("./") && !relative.startsWith("../")) relative = `./${relative}`;
    // Written the way it was where that finds the document from here, and
    // otherwise as a relative path, which always does.
    let out: string;
    if (style === "root") out = target;
    else if (style === "name" && after.name(stemOf(target), fromAfter) === target) out = target.slice(target.lastIndexOf("/") + 1);
    else out = relative;
    if (reads(out) !== target) out = relative;
    const written = angle !== undefined ? `<${out}${frag2}>` : `${encode(out, encodedChars(rawPath))}${frag2}`;
    return `${bang}[${label}](${written}${title ?? ""})`;
  };

  let out = "";
  let at = 0;
  for (const [s, e] of openRanges(text)) {
    base = s;
    out += text.slice(at, s) + text.slice(s, e).replace(LINK, rewrite);
    at = e;
  }
  return out + text.slice(at);
}

// ------------------------------------------------------------ the library

/** Every document's id in the library (Templates too; nothing hidden, so
 *  not the trash). */
export function libraryIds(lib: string, dir = "", depth = 0): string[] {
  if (depth > 8) return [];
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(path.join(lib, dir), { withFileTypes: true });
  } catch {
    return [];
  }
  return entries.flatMap((e) => {
    if (e.name.startsWith(".")) return [];
    const id = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) return libraryIds(lib, id, depth + 1);
    return e.isFile() && e.name.endsWith(".md") ? [id] : [];
  });
}

/** The organisation's shared folder in this library, if there is one
 *  (as the app records it: src-tauri/src/history.rs `org_folder`). */
export function orgFolder(lib: string): string | null {
  try {
    return fs.readFileSync(path.join(lib, ".simplesaurus", "org"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

const under = (id: string, folder: string) => id.startsWith(`${folder}/`);

/** Whether a document's links may need changing for these moves: it moved,
 *  or it mentions a moved document's old or new name (a cheap check, so a
 *  title change doesn't parse every document). */
export function mayLink(text: string, moved: boolean, moves: Map<string, string>, titles: Titles = NO_TITLES): boolean {
  if (moved || text.includes("%")) return true;
  const t = lower(text);
  for (const title of titles.keys()) if (t.includes(title)) return true;
  for (const [from, to] of moves) {
    for (const id of [from, to]) {
      const s = lower(stemOf(id));
      if (t.includes(s) || t.includes(s.replaceAll(" ", "%20"))) return true;
    }
  }
  return false;
}

/**
 * After documents' paths changed on disk (`moves`: old id -> new id), keep
 * every link to them working, and the moved documents' own relative links.
 * Documents in the organisation's shared folder are changed only when a
 * moved document is in it (before or after): a private move never changes
 * everyone's text. Returns the ids of the documents rewritten.
 */
/** `titles` without those some other document has now. */
function soleTitles(lib: string, now: string[], before: string[], titles: Titles): Titles {
  if (!titles.size) return titles;
  const kept = new Map(titles);
  now.forEach((id, i) => {
    let text: string;
    try {
      text = fs.readFileSync(path.join(lib, id), "utf8");
    } catch {
      return;
    }
    const t = lower((titleOf(text) ?? "").trim());
    if (kept.has(t) && kept.get(t) !== before[i]) kept.delete(t);
  });
  return kept;
}

export function relinkLibrary(lib: string, moves: Map<string, string>, write = writeWhole, titles: Titles = NO_TITLES): string[] {
  const real = new Map([...moves].filter(([a, b]) => a !== b));
  if (!real.size && !titles.size) return [];
  const now = libraryIds(lib);
  const back = new Map([...real].map(([a, b]) => [b, a]));
  const before = now.map((id) => back.get(id) ?? id);
  // A title another document has is that document's: a link written with
  // it may have been to either, so it is left as written. (A new document
  // passes through other documents' titles as its own is typed.)
  titles = soleTitles(lib, now, before, titles);
  if (!real.size && !titles.size) return [];
  const org = orgFolder(lib);
  const orgMoved = !!org && [...real].some(([a, b]) => under(a, org) || under(b, org));
  const changed: string[] = [];
  for (const id of now) {
    if (org && under(id, org) && !orgMoved) continue;
    const old = back.get(id) ?? id;
    const file = path.join(lib, id);
    // Written only if the file still holds what was read (Simplesaurus may
    // have it open, and save meanwhile); else read and rewritten again, as
    // the app's own rewriter does (links.rs `relink_file`).
    for (let tries = 0; tries < 3; tries++) {
      let text: string;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        break;
      }
      if (!mayLink(text, back.has(id), real, titles)) break;
      const next = relink(text, old, real, before, undefined, titles);
      if (next === text) break;
      try {
        write(file, next, text);
      } catch (e) {
        if (e instanceof Changed) continue;
        throw e;
      }
      changed.push(id);
      break;
    }
  }
  return changed;
}

/**
 * After headings of `doc` changed their link names (`names`: old to new,
 * headings.ts `anchorChanges`), keep links to them from other documents
 * working: "Doc.md#2-method" becomes "Doc.md#3-method". The organisation's
 * shared documents are changed only when `doc` is one of them. Returns the
 * ids of the documents rewritten.
 */
export function reanchorLibrary(lib: string, doc: string, names: Map<string, string>, write = writeWhole): string[] {
  if (!names.size) return [];
  const ids = libraryIds(lib);
  const org = orgFolder(lib);
  const stem = lower(stemOf(doc));
  const changed: string[] = [];
  for (const id of ids) {
    if (id === doc || (org && under(id, org) && !under(doc, org))) continue;
    const file = path.join(lib, id);
    for (let tries = 0; tries < 3; tries++) {
      let text: string;
      try {
        text = fs.readFileSync(file, "utf8");
      } catch {
        break;
      }
      const t = lower(text);
      if (!t.includes("#") || !(t.includes(stem) || t.includes(stem.replaceAll(" ", "%20")) || t.includes("%"))) break;
      const next = relink(text, id, new Map(), ids, { doc, names });
      if (next === text) break;
      try {
        write(file, next, text);
      } catch (e) {
        if (e instanceof Changed) continue;
        throw e;
      }
      changed.push(id);
      break;
    }
  }
  return changed;
}
