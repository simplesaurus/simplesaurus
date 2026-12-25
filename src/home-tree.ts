// What the "Desk and columns" home page (home-desk.ts) shows, worked out
// from the lists of folders and documents: the library as a tree, the
// documents to go back to, the folders gone to most, and what a folder has
// inside it by name. No drawing here.

import { chainOf, isWhole } from "./linked";

/** A document, as far as this needs to know one (home.ts `DocSummary`). */
export interface TreeDoc {
  id: string;
  modified: number;
}

export interface Folder<D> {
  /** "" is the library itself. */
  path: string;
  /** The folders directly in it, by name (2 before 10). */
  folders: string[];
  /** The documents directly in it, in the order they were given. */
  docs: D[];
  /** Every document in it and in the folders inside it. */
  count: number;
}

const folderOf = (id: string) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");

/** A folder and each one holding it, from the outside in, without the
 *  library itself: "a/b" gives "a", "a/b". */
export const chain = chainOf;

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** Every folder of the library by its path. Goes once through each list, so
 *  a library of ten thousand documents takes a few milliseconds. */
export function libraryTree<D extends TreeDoc>(folders: readonly string[], docs: readonly D[]): Map<string, Folder<D>> {
  const tree = new Map<string, Folder<D>>();
  const root: Folder<D> = { path: "", folders: [], docs: [], count: 0 };
  tree.set("", root);
  const at = (path: string): Folder<D> => {
    let into = root;
    for (const p of chain(path)) {
      let f = tree.get(p);
      if (!f) {
        tree.set(p, (f = { path: p, folders: [], docs: [], count: 0 }));
        into.folders.push(p);
      }
      into = f;
    }
    return into;
  };
  for (const f of folders) at(f);
  for (const d of docs) {
    const folder = folderOf(d.id);
    // (A document in a folder the list of folders doesn't have yet still shows.)
    at(folder).docs.push(d);
    for (const p of ["", ...chain(folder)]) tree.get(p)!.count++;
  }
  for (const f of tree.values()) f.folders.sort((a, b) => Number(isWhole(a)) - Number(isWhole(b)) || byName.compare(a, b));
  return tree;
}

/** The documents to go back to: those opened last, then, while few have
 *  been opened, those changed last. */
export function recentDocs<D extends TreeDoc>(docs: readonly D[], opened: Readonly<Record<string, number>>, most: number): D[] {
  return [...docs].sort((a, b) => (opened[b.id] ?? 0) - (opened[a.id] ?? 0) || b.modified - a.modified).slice(0, most);
}

/** Documents under a heading that says when they were opened. */
export interface Group<D> {
  name: string;
  docs: D[];
}

const DAY = 24 * 60 * 60 * 1000;

/** `docs` (as recentDocs gives them) by when each was opened. Those never
 *  opened, which come last, are there because they changed. */
export function byDay<D extends TreeDoc>(docs: readonly D[], opened: Readonly<Record<string, number>>, now: number): Group<D>[] {
  const midnight = new Date(now).setHours(0, 0, 0, 0);
  const groups: Group<D>[] = [];
  for (const d of docs) {
    const at = opened[d.id];
    const name = !at ? "Changed lately" : at >= midnight ? "Today" : at >= midnight - DAY ? "Yesterday" : at >= midnight - 6 * DAY ? "Earlier this week" : "Before that";
    const last = groups.at(-1);
    if (last?.name === name) last.docs.push(d);
    else groups.push({ name, docs: [d] });
  }
  return groups;
}

/** The folders gone to most, by the documents opened in them: each counts
 *  for less the longer ago it was (about a third after a week). By what was
 *  opened and not by what changed, or a sync that rewrites a thousand files
 *  would fill the list. Those at the top of the library are left out: they
 *  are always on screen. */
export function usedFolders(docs: readonly TreeDoc[], opened: Readonly<Record<string, number>>, now: number, most: number): string[] {
  const score = new Map<string, number>();
  for (const d of docs) {
    const at = opened[d.id];
    const folder = folderOf(d.id);
    if (!at || chain(folder).length < 2) continue;
    score.set(folder, (score.get(folder) ?? 0) + Math.exp(-Math.max(0, now - at) / DAY / 7));
  }
  return [...score].sort((a, b) => b[1] - a[1] || byName.compare(a[0], b[0])).slice(0, most).map(([path]) => path);
}

/** Everything inside `folder`, however deep, with `words` in its name:
 *  folders by path, then documents in the order they were given. */
export function namedInside<D extends TreeDoc & { title: string }>(tree: ReadonlyMap<string, Folder<D>>, docs: readonly D[], folder: string, words: string): { folders: string[]; docs: D[] } {
  const inside = folder ? `${folder}/` : "";
  const want = words.toLowerCase().split(/\s+/).filter(Boolean);
  const has = (name: string) => ((n) => want.every((w) => n.includes(w)))(name.toLowerCase());
  return {
    folders: [...tree.keys()].filter((p) => p !== folder && p.startsWith(inside) && has(p.slice(p.lastIndexOf("/") + 1))).sort(byName.compare),
    docs: docs.filter((d) => d.id.startsWith(inside) && has(d.title)),
  };
}
