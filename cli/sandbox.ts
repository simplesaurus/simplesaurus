// How an add-on is run: in Node.js's permission model, so it can reach the
// internet and keep files in a folder of its own, and nothing else on the
// computer. The app does the same (addons.rs `sandbox_args`), and both are
// tested against an add-on that tries to get out (tests/addons-sandbox.test.ts).
//
// With --permission an add-on may:
//   read     its own folder (its program) and its data folder;
//   write    its data folder only;
//   connect  to the network (Node.js has no permission for that).
// and may not: read or write anywhere else, start a program, start a
// thread, load native code, or use WASI. Its environment holds only what
// it needs (no tokens or keys from the person's shell), with its data
// folder as its home and its temporary folder inside it.
//
// Node.js doesn't check links: a link inside the add-on's folders to a file
// outside would be read. An add-on can't make one (--permission refuses),
// installing never writes one, and an add-on whose folders hold one isn't
// started (`linkIn`).

import fs from "node:fs";
import path from "node:path";

/** Where an add-on keeps its files: beside the add-ons, not inside its own
 *  folder, so an update or a reinstall keeps them. */
export const dataDir = (config: string, id: string) => path.join(config, "addon-data", id);

/** Node.js's arguments for running `program` from `dir` with `data` as its
 *  only writable folder. */
export function sandboxArgs(dir: string, data: string, program: string): string[] {
  return ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-read=${data}`, `--allow-fs-write=${data}`, program];
}

/** The add-on's environment: nothing of the person's but what a program
 *  needs to start and reach the network on each system. */
export function sandboxEnv(data: string, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const tmp = path.join(data, "tmp");
  const env: Record<string, string> = { HOME: data, USERPROFILE: data, TMPDIR: tmp, TMP: tmp, TEMP: tmp, NODE_OPTIONS: "" };
  // Windows can't open a network connection without these.
  for (const k of ["SystemRoot", "SYSTEMROOT", "windir", "WINDIR"]) if (from[k]) env[k] = from[k]!;
  for (const k of ["LANG", "LC_ALL", "TZ"]) if (from[k]) env[k] = from[k]!;
  return env;
}

/** The first link in `dir` (searched through), if there is one. */
export function linkIn(dir: string): string | null {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return null;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) return p;
    if (e.isDirectory()) {
      const inner = linkIn(p);
      if (inner) return inner;
    }
  }
  return null;
}

/** Make the add-on's data folder (and its temporary folder), and say why it
 *  can't be run if either of its folders holds a link. Folders are given
 *  as their real paths, as --allow-fs-read needs them. */
export function prepareSandbox(dir: string, data: string): { dir: string; data: string } {
  fs.mkdirSync(path.join(data, "tmp"), { recursive: true });
  const real = { dir: fs.realpathSync(dir), data: fs.realpathSync(data) };
  for (const d of [real.dir, real.data]) {
    const link = linkIn(d);
    if (link) throw new Error(`it has a link in its folders (${link}), which could reach outside them, so it isn't started`);
  }
  return real;
}
