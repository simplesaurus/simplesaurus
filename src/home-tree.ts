// What the "Desk and columns" home page (home-desk.ts) shows, worked out
// from the lists of folders and documents: the library as a tree, the
// documents to go back to, and the folders being worked in. No drawing here.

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
export const chain = (path: string): string[] => (path ? path.split("/").map((_, i, parts) => parts.slice(0, i + 1).join("/")) : []);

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
  for (const f of tree.values()) f.folders.sort(byName.compare);
  return tree;
}

/** The documents to go back to: those opened last, then, while few have
 *  been opened, those changed last. */
export function recentDocs<D extends TreeDoc>(docs: readonly D[], opened: Readonly<Record<string, number>>, most: number): D[] {
  return [...docs].sort((a, b) => (opened[b.id] ?? 0) - (opened[a.id] ?? 0) || b.modified - a.modified).slice(0, most);
}

export interface Busy<D> {
  path: string;
  /** Its documents changed last, in it or in folders inside it. */
  newest: D[];
  /** How many changed in the last seven days. */
  thisWeek: number;
}

const DAY = 24 * 60 * 60 * 1000;
/** A folder deeper than this counts towards the one this deep that it is
 *  in: "Clients/Acme" and not each of the folders inside it. */
const DEEP = 2;

/** The folders being worked in, busiest first: every change counts, and
 *  counts for less the longer ago it was (about a third after a week). */
export function busyFolders<D extends TreeDoc>(docs: readonly D[], now: number, most: number, each: number): Busy<D>[] {
  const found = new Map<string, Busy<D> & { score: number }>();
  for (const d of [...docs].sort((a, b) => b.modified - a.modified)) {
    const path = folderOf(d.id).split("/").slice(0, DEEP).join("/");
    if (!path) continue;
    let f = found.get(path);
    if (!f) found.set(path, (f = { path, newest: [], thisWeek: 0, score: 0 }));
    const days = Math.max(0, now - d.modified) / DAY;
    f.score += Math.exp(-days / 7);
    if (days < 7) f.thisWeek++;
    if (f.newest.length < each) f.newest.push(d);
  }
  // (Level scores, as of folders untouched for years: the one changed last,
  // which is the order they were found in.)
  return [...found.values()].sort((a, b) => b.score - a.score).slice(0, most).map(({ path, newest, thisWeek }) => ({ path, newest, thisWeek }));
}
