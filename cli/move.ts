import fs from "node:fs";
import path from "node:path";
import { freeName } from "./core";

/** Move a document to the first free numbered name, without replacing a
 * competing document or unlinking a newer save at the old path. */
export function moveDocument(file: string, dir: string): string {
  const stem = path.basename(file, ".md");
  const taken = new Set(fs.readdirSync(dir));
  const stage = fs.mkdtempSync(path.join(dir, ".moving-"));
  const parked = path.join(stage, path.basename(file));
  let keepStage = false;
  try {
    // Check hard-link support (and the filesystem boundary) before taking
    // the source out of the library. Never fall back to a replacing rename.
    const probe = path.join(stage, "probe");
    fs.linkSync(file, probe);
    fs.unlinkSync(probe);
    fs.renameSync(file, parked);
    keepStage = true;
    let name: string;
    try {
      for (;;) {
        name = freeName(taken, stem);
        try {
          fs.linkSync(parked, path.join(dir, name));
          break;
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
          taken.add(name);
        }
      }
    } catch (e) {
      // Restore only if no editor has saved at the old name in the meantime.
      try {
        fs.linkSync(parked, file);
      } catch {
        throw new Error(`Could not restore ${file} after the move failed (${e}). Its contents are at ${parked}.`);
      }
      keepStage = false;
      throw e;
    }
    keepStage = false;
    return name;
  } finally {
    if (!keepStage) fs.rmSync(stage, { recursive: true });
  }
}
