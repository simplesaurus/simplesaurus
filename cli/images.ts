// Moving a document's images from this computer with it: the same rules as
// the app (src-tauri/src/images.rs, carry and tidy). Each image the document
// links to is copied into `images/` in the new folder; an old copy that no
// document in its folder or in the trash uses any more is removed.

import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const DIR = "images";
const KINDS = ["png", "jpg", "jpeg", "gif", "webp", "svg", "avif", "bmp"];
const LINK = /(!\[[^\]]*\]\(\s*<?|<img\b[^>]*?\bsrc=")([^)\s>"]+)/g;

/** The file a link from a document in `docDir` points to, inside `lib`. */
function resolve(lib: string, docDir: string, src: string): string | null {
  let s: string;
  try {
    s = decodeURIComponent(src.split(/[?#]/)[0]);
  } catch {
    return null;
  }
  if (!s || s.includes(":") || s.startsWith("/") || s.startsWith("\\")) return null;
  if (!KINDS.includes(path.extname(s).slice(1).toLowerCase())) return null;
  const full = path.resolve(docDir, s);
  return full.startsWith(path.resolve(lib) + path.sep) ? full : null;
}

const slug = (stem: string) =>
  stem.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "image";

/** `text` (a document in `fromDir`) with its images brought to `toDir`; and the old copies. */
export function carryImages(lib: string, fromDir: string, toDir: string, text: string): { text: string; old: string[] } {
  const old: string[] = [];
  const dir = path.join(toDir, DIR);
  const out = text.replace(LINK, (all, lead: string, src: string) => {
    const from = resolve(lib, fromDir, src);
    if (!from) return all;
    let bytes: Buffer;
    try {
      bytes = fs.readFileSync(from);
    } catch {
      return all;
    }
    let file = path.basename(from);
    let there: Buffer | null = null;
    try {
      there = fs.readFileSync(path.join(dir, file));
    } catch {
      /* free */
    }
    fs.mkdirSync(dir, { recursive: true });
    if (there && !there.equals(bytes)) {
      // A different image has the name: named by content instead.
      const ext = path.extname(file).slice(1).toLowerCase().replace("jpeg", "jpg");
      file = `${slug(path.basename(file, path.extname(file)))}-${createHash("sha256").update(bytes).digest("hex").slice(0, 8)}.${ext}`;
      if (!fs.existsSync(path.join(dir, file))) fs.writeFileSync(path.join(dir, file), bytes);
    } else if (!there) fs.copyFileSync(from, path.join(dir, file));
    const target = path.join(dir, file);
    if (from !== target) old.push(from);
    return resolve(lib, toDir, src) === target ? all : `${lead}${DIR}/${file.replace(/ /g, "%20")}`;
  });
  return { text: out, old };
}

/** Remove old copies nothing uses: no document beside them, none in the trash. */
export function tidyImages(lib: string, old: string[]) {
  const texts = (dir: string) => {
    try {
      return fs.readdirSync(dir).filter((f) => f.endsWith(".md")).map((f) => fs.readFileSync(path.join(dir, f), "utf8"));
    } catch {
      return [];
    }
  };
  const trashed = texts(path.join(lib, ".trash"));
  for (const file of old) {
    const images = path.dirname(file);
    if (path.basename(images) !== DIR) continue;
    const names = [path.basename(file), path.basename(file).replace(/ /g, "%20")];
    const used = (t: string) => names.some((n) => t.includes(n));
    if (texts(path.dirname(images)).some(used) || trashed.some(used)) continue;
    fs.rmSync(file, { force: true });
    try {
      fs.rmdirSync(images);
    } catch {
      /* not empty */
    }
  }
}
