// How an add-on is run: in Node.js's permission model, so it can reach the
// internet and keep files in a folder of its own, and nothing else on the
// computer. The app does the same (addons.rs `sandbox_args`), and both are
// tested against an add-on that tries to get out (tests/addons-sandbox.test.ts).
//
// With --permission an add-on may:
//   read     its own folder (its program) and its data folder;
//   write    its data folder only;
//   connect  to the internet and this computer's servers, only if its
//            addon.json asks for "network" (API 1 add-ons all do) and the
//            person hasn't kept it offline in Settings (`addonsOffline`).
// and may not: read or write anywhere else, start a program, start a
// thread, load native code, or use WASI.
//
// Node.js keeps a program off the network from version 25 (with
// --permission, unless --allow-net is given). An older one can't, and
// doesn't know the flag: there an add-on that may connect is started
// without it. One that may not isn't started by the app, which ships a
// Node.js new enough, so only a broken install meets this; the command
// starts it anyway and warns, since run on a developer's own older Node.js
// it would otherwise start no add-on at all (`networkArgs`). Its environment holds only what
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
 *  only writable folder, and the network if `network` (`networkArgs`). */
export function sandboxArgs(dir: string, data: string, program: string, network: string[] = []): string[] {
  return ["--permission", `--allow-fs-read=${dir}`, `--allow-fs-read=${data}`, `--allow-fs-write=${data}`, ...network, program];
}

/** Whether Node.js `version` (as `node --version` says it) can keep a
 *  program off the network: from 25. */
export const blocksNetwork = (version: string) => Number(/^v?(\d+)/.exec(version.trim())?.[1] ?? 0) >= 25;

/** The network's part of the arguments: --allow-net if it may connect and
 *  Node.js `version` knows the flag. If it may not connect and this Node.js
 *  can't stop it, `strict` throws; otherwise `warn` is told and it goes on. */
export function networkArgs(network: boolean, version: string, strict = true, warn: (message: string) => void = () => {}): string[] {
  if (blocksNetwork(version)) return network ? ["--allow-net"] : [];
  if (network) return [];
  const why = `it isn't allowed the internet, and the Node.js it would run with (${version.trim()}) can't keep it off: that needs Node.js 25 or newer`;
  if (strict) throw new Error(why);
  warn(why);
  return [];
}

/** Whether the add-on `id`, whose addon.json gives `permissions`, may
 *  connect: if it asks, and the person hasn't kept it offline. `config` is
 *  the settings' folder, which holds config.json. */
export function mayConnect(config: string, id: string, permissions: readonly string[]): boolean {
  if (!permissions.includes("network")) return false;
  try {
    const offline = JSON.parse(fs.readFileSync(path.join(config, "config.json"), "utf8")).addonsOffline;
    return !(Array.isArray(offline) && offline.includes(id));
  } catch {
    return true;
  }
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
