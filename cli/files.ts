// Writing library files from the command line, by the app's rules
// (src-tauri/src/library.rs `write_whole`, src-tauri/src/trash.rs `put`).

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
