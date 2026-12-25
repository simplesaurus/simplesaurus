// Folders outside the library shown with its own ("Add local
// folder…": local-folder.ts): what is in them, as last read (src-tauri/src/linked.rs lists
// them), and how their paths are taken apart.
//
// A document or folder in one has its whole path as its id
// ("/data/uni/2026/notes.md"). The folder that was linked is at the top,
// beside the library's own: "/data/uni" is shown as "uni", with nothing
// above it. Whatever shows folders goes by `parentOf` and `chainOf` here,
// and not by the "/"s, so that it holds for both.
//
// The list is read apart from the library's, and never waited for by the
// home page: a drive that is asleep must not hold up the library. What is
// shown is what was read last, and is drawn again when that changes
// (onLinked).

import { invoke } from "@tauri-apps/api/core";
import type { DocSummary } from "./home";

export interface Linked {
  roots: string[];
  /** Those added that aren't there now: on a drive that isn't connected, say. */
  missing: string[];
  folders: string[];
  docs: DocSummary[];
  /** There is more in them than is listed. */
  cut: boolean;
}

const NONE: Linked = { roots: [], missing: [], folders: [], docs: [], cut: false };
let now: Linked = NONE;
let same = JSON.stringify(NONE);
let read = false;
const watchers = new Set<() => void>();

/** Is this a path outside the library, and not one relative to it? */
export const isWhole = (path: string) => path.startsWith("/") || path.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(path);

/** What is in the linked folders, as last read. */
export const linked = (): Readonly<Linked> => now;
/** Have they been read since the app started? */
export const linkedRead = () => read;

/** Told when what is in them changed. Returns the unsubscribe. */
export const onLinked = (f: () => void) => (watchers.add(f), () => void watchers.delete(f));

/** What is in them is `next` now. */
export function setLinked(next: Linked) {
  read = true;
  const text = JSON.stringify(next);
  if (text === same) return;
  same = text;
  now = next;
  for (const f of [...watchers]) f();
}

let reading: Promise<void> | null = null;
let again = false;
/** Read them afresh. Asked again meanwhile, they are read once more after. */
export function readLinked(): Promise<void> {
  if (reading) {
    again = true;
    return reading;
  }
  reading = (async () => {
    do {
      again = false;
      // (One that can't be read stays as it was.)
      const next = await invoke<Linked | null>("list_linked").catch(() => null);
      if (next?.roots) setLinked(next);
      read = true;
    } while (again);
  })().finally(() => (reading = null));
  return reading;
}

const holds = (root: string, path: string) => path === root || path.startsWith(root.endsWith("/") ? root : `${root}/`);

/** The linked folder that `path` is, or is in. */
export const rootOf = (path: string): string | null => (isWhole(path) ? (now.roots.find((r) => holds(r, path)) ?? null) : null);

/** Is document or folder `path` in a linked folder? */
export const isLinked = (path: string) => rootOf(path) !== null;

/** The folder that holds a folder ("" for the top). */
export const parentOf = (folder: string) => (now.roots.includes(folder) ? "" : folder.slice(0, Math.max(0, folder.lastIndexOf("/"))));

/** A folder and each one holding it, from the outside in: "a/b" gives "a",
 *  "a/b"; "/data/uni/2026", linked at /data/uni, "/data/uni", "/data/uni/2026". */
export function chainOf(folder: string): string[] {
  if (!folder) return [];
  const root = rootOf(folder);
  // (A whole path in no linked folder: its drive isn't there, or not read yet.)
  if (root === null && isWhole(folder)) return [folder];
  const out: string[] = root === null ? [] : [root];
  for (let at = folder.indexOf("/", root === null ? 0 : root.length + 1); at > 0; at = folder.indexOf("/", at + 1)) out.push(folder.slice(0, at));
  if (out.at(-1) !== folder) out.push(folder);
  return out;
}

/** A folder's own name. */
export const nameOf = (folder: string) => folder.slice(folder.lastIndexOf("/") + 1);

/** Where a folder is, in words: "uni › 2026 › notes". */
export const trail = (folder: string) => chainOf(folder).map(nameOf).join(" › ");
