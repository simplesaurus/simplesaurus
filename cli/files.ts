// Writing library files from the command line, by the app's rules
// (src-tauri/src/library.rs `write_whole`, src-tauri/src/trash.rs `put`).

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

let next = 0;

/** A file no longer holds what the command read from it. */
export class Changed extends Error {
  constructor(file: string) {
    super(`${path.basename(file)} changed while this command ran (Simplesaurus saved it, or another command wrote it). Nothing was written: run the command again.`);
  }
}

const read = (file: string) => {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
};

/** Write `text` to `file` whole: to a hidden file beside it, confirmed on
 *  disk, then renamed over it, so a full disk or a killed process never
 *  leaves it empty or cut short. (The app's folder watcher ignores hidden
 *  names.) With `seen`, the text the new one was made from: the file is
 *  replaced only if it still holds that, else `Changed` is thrown and it is
 *  left alone. Simplesaurus may have the document open, and saves what is
 *  typed within a second; the app's own saves make the same check
 *  (library.rs `save_doc_now`), but its lock is inside the app, so the
 *  command has to look for itself. */
export function writeWhole(file: string, text: string, seen?: string) {
  const tmp = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}-${next++}.saving`);
  try {
    const fd = fs.openSync(tmp, "w");
    try {
      const bytes = Buffer.from(text, "utf8");
      let at = 0;
      while (at < bytes.length) at += fs.writeSync(fd, bytes, at);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    // Looked at last, just before the file is replaced.
    if (seen !== undefined && read(file) !== seen) throw new Changed(file);
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
}

/** Where a document's waiting clashes are kept: by a hash of its path, as
 *  the app names them (src-tauri/src/conflicts.rs `file`). */
const clashFile = (lib: string, id: string) => path.join(lib, ".simplesaurus", "conflicts", `${crypto.createHash("sha256").update(id, "utf8").digest("hex").slice(0, 24)}.json`);

/** A document's files kept beside it under its path follow it when its
 *  path changes, as in the app (src-tauri/src/library.rs
 *  `side_files_moved`, conflicts.rs `moved`): its clashes waiting to be
 *  resolved, and its page map. `from` and `to` are a document's ids or a
 *  folder's paths (everything inside follows). Without this a document the
 *  command renames, moves or deletes opens in the app with its clashes no
 *  longer offered, and their record is left for the next document of that
 *  name. Never fails what moved the document. */
export function sideFilesMoved(lib: string, from: string, to: string) {
  if (from === to) return;
  const inside = (p: string) => p === from || p.startsWith(`${from}/`);
  try {
    const dir = path.join(lib, ".simplesaurus", "conflicts");
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
      if (!name.endsWith(".json")) continue;
      const file = path.join(dir, name);
      let rec: { path?: string; clashes?: unknown[] };
      try {
        rec = JSON.parse(fs.readFileSync(file, "utf8"));
      } catch {
        continue;
      }
      if (typeof rec.path !== "string" || !inside(rec.path)) continue;
      const moved = to + rec.path.slice(from.length);
      // Added to any already waiting under the new path.
      let there: { clashes?: unknown[] } = {};
      try {
        there = JSON.parse(fs.readFileSync(clashFile(lib, moved), "utf8"));
      } catch {
        /* none there */
      }
      writeWhole(clashFile(lib, moved), JSON.stringify({ ...rec, path: moved, clashes: [...(there.clashes ?? []), ...(rec.clashes ?? [])] }, null, 2));
      fs.rmSync(file, { force: true });
    }
    const maps = path.join(lib, ".simplesaurus-pages");
    const [a, b] = [from.replaceAll("/", "__"), to.replaceAll("/", "__")];
    for (const name of fs.existsSync(maps) ? fs.readdirSync(maps) : []) {
      if (!name.endsWith(".json") || !name.startsWith(a)) continue;
      const rest = name.slice(a.length, -".json".length);
      if (rest === "" || rest.startsWith("__")) fs.renameSync(path.join(maps, name), path.join(maps, `${b}${rest}.json`));
    }
  } catch {
    /* a side file that can't follow is left where it was */
  }
}

/** Move document `id` (its file is `file`) into the library's trash, named
 *  by the time and its old path, and record it in the trash's index so
 *  Restore puts it back in its folder. A name already in the trash is never
 *  replaced. Returns its name in the trash. */
export function moveToTrash(lib: string, id: string, file: string, now = Date.now()): string {
  const trash = path.join(lib, ".trash");
  fs.mkdirSync(trash, { recursive: true });
  const secs = Math.floor(now / 1000);
  const flat = id.replaceAll("/", "-");
  let name = `${secs}-${flat}`;
  for (let n = 2; fs.existsSync(path.join(trash, name)); n++) name = `${secs}-${n}-${flat}`;
  fs.renameSync(file, path.join(trash, name));
  sideFilesMoved(lib, id, `.trash/${name}`);
  const indexFile = path.join(trash, ".index.json");
  let index: Record<string, { original: string; deleted: number }> = {};
  try {
    index = JSON.parse(fs.readFileSync(indexFile, "utf8"));
  } catch {
    /* first item */
  }
  index[name] = { original: id, deleted: secs * 1000 };
  writeWhole(indexFile, JSON.stringify(index, null, 2));
  return name;
}
