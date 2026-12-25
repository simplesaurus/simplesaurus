// What the files tree shows (file-tree.ts draws it): the rows for a
// workspace, given the library's folders and documents and which folders
// are open. Nothing here touches the page, so it is tested on its own
// (tests/file-tree.test.ts).
//
// The workspace is the folder the tree is rooted at ("" is the whole
// library). Its row comes first; under it are its folders, then its
// documents, each folder's the same way when it is open. Opening and
// closing folders never changes the workspace: only "Set as workspace" on
// a folder, and widening it to the folder that holds it, do.

import { chainOf, isLinked, parentOf } from "./linked";

/** A document as the tree needs it. */
export interface TreeDoc {
  id: string;
  title: string;
}

export type Row =
  /** The workspace itself. */
  | { kind: "root"; path: string; name: string; level: 1; open: boolean }
  | { kind: "folder"; path: string; name: string; level: number; open: boolean; shared: boolean; empty: boolean; /** In a folder outside the library (linked.ts). */ linked: boolean }
  | { kind: "doc"; id: string; title: string; level: number; folder: string };

/** The name a workspace's row shows for the whole library. */
export const LIBRARY = "Library";

/** The folder a document is in ("" for none). */
export const folderOfDoc = (id: string) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");

/** The folder that holds `path` ("" for the library, and for a linked folder). */
export const parentFolder = parentOf;

/** A folder's own name: the last part of its path. */
export const folderName = (path: string) => (path ? path.slice(path.lastIndexOf("/") + 1) : LIBRARY);

/** Is `path` the folder `folder`, or inside it? Everything is in "". */
export const within = (path: string, folder: string) => !folder || path === folder || path.startsWith(`${folder}/`);

/** A row's key, the same from one drawing to the next: what keeps focus
 *  and selection on it. */
export const rowKey = (r: Row) => (r.kind === "doc" ? `d:${r.id}` : `${r.kind === "root" ? "r" : "f"}:${r.path}`);

const byName = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });

/** The workspace to show: `wanted`, or the nearest folder holding it that
 *  still exists (it was renamed or deleted since). */
export function workspaceIn(wanted: string, folders: readonly string[]): string {
  let at = wanted;
  while (at && !folders.includes(at)) at = parentFolder(at);
  return at;
}

/** The workspace once document `id` is on screen: the folder it is in, the
 *  smallest that holds it, so the tree starts at what is beside it.
 *  "browsed": opened from the tree itself, made beside the open document,
 *  or the open document renamed or moved. The workspace then stays as it is
 *  (the tree mustn't shrink under the person looking through it), unless
 *  the document is no longer in it. */
export function workspaceFor(id: string, workspace: string, how: "opened" | "browsed"): string {
  const folder = folderOfDoc(id);
  return how === "browsed" && within(folder, workspace) ? workspace : folder;
}

/** The rows for `workspace`, with the folders in `open` open. `shared` is
 *  the organisation's folder, marked as such. */
export function rows(o: { folders: readonly string[]; docs: readonly TreeDoc[]; workspace: string; open: ReadonlySet<string>; shared?: string | null }): [Row, ...Row[]] {
  const kids = new Map<string, string[]>();
  for (const f of o.folders) {
    const parent = parentFolder(f);
    if (!kids.has(parent)) kids.set(parent, []);
    kids.get(parent)!.push(f);
  }
  const docsIn = new Map<string, TreeDoc[]>();
  for (const d of o.docs) {
    const f = folderOfDoc(d.id);
    if (!docsIn.has(f)) docsIn.set(f, []);
    docsIn.get(f)!.push(d);
  }
  const open = o.open.has(o.workspace);
  const out: [Row, ...Row[]] = [{ kind: "root", path: o.workspace, name: folderName(o.workspace), level: 1, open }];
  const add = (folder: string, level: number) => {
    for (const f of [...(kids.get(folder) ?? [])].sort((a, b) => Number(isLinked(a)) - Number(isLinked(b)) || byName.compare(folderName(a), folderName(b)))) {
      const open = o.open.has(f);
      out.push({ kind: "folder", path: f, name: folderName(f), level, open, shared: f === o.shared, empty: !kids.has(f) && !docsIn.has(f), linked: isLinked(f) });
      if (open) add(f, level + 1);
    }
    for (const d of [...(docsIn.get(folder) ?? [])].sort((a, b) => byName.compare(a.title, b.title) || byName.compare(a.id, b.id))) {
      out.push({ kind: "doc", id: d.id, title: d.title || "Untitled", level, folder });
    }
  };
  if (open) add(o.workspace, 2);
  return out;
}

/** The open folders once folder `from` became `to` (renamed or moved): the
 *  ones inside it follow. */
export function movedOpen(open: ReadonlySet<string>, from: string, to: string): Set<string> {
  return new Set([...open].map((f) => (within(f, from) && from ? `${to}${f.slice(from.length)}` : f)));
}

/** The folders to open so that document `id` shows in `workspace`'s tree:
 *  those between the workspace and it. Empty if it isn't in the workspace. */
export function toReveal(id: string, workspace: string): string[] {
  const folder = folderOfDoc(id);
  if (!within(folder, workspace) || (workspace && !id.startsWith(`${workspace}/`))) return [];
  return [workspace, ...chainOf(folder).filter((f) => f !== workspace && within(f, workspace)).reverse()];
}

/** Where something dropped on `row` goes: a folder or the workspace into
 *  itself, a document into the folder it is in. */
export const dropFolder = (row: Row) => (row.kind === "doc" ? row.folder : row.path);

/** May folder `path` be dropped into `into`? Not into itself or a folder
 *  inside it, nor where it already is. */
export const folderMayGo = (path: string, into: string) => !isLinked(path) && !isLinked(into) && !within(into, path) && parentFolder(path) !== into;
