// Programs an add-on starts (API 3). An add-on can't start a program itself
// (its sandbox refuses), so it asks Simplesaurus to, naming one of the
// programs its addon.json lists (manifest.ts `programs`). Whoever runs the
// add-on starts it: the app in addons.rs, the simplesaurus command in
// cli/programs.ts, each in a sandbox of the program's own:
//
//   reads    the computer's own folders (its programs and libraries), the
//            add-on's folder, and its data folder (`storage`), read-only, so
//            the add-on can hand it files;
//   writes   a home of its own (<config>/addon-programs/<id>, its HOME and
//            temporary folder), and the open document's folder if it has
//            "document-folder" access;
//   network  only if the add-on has the network permission and the person
//            hasn't kept it offline;
// and sees no one's home folder, no other files the person keeps, and none
// of their environment. On Linux the sandbox is bubblewrap (bwrap), on a Mac
// sandbox-exec; Windows has none yet, so there programs aren't started.
//
// Its home is apart from the add-on's data folder, which the add-on can
// read: a link a program makes (uv's environments are full of them) would
// otherwise let the add-on read whatever it points to, as Node.js's
// permission model follows links.
//
//   The add-on asks Simplesaurus
//     process/start { program, args?, cwd?: "home" | "document-folder" }
//                   -> { handle, cwd, document }  document: the open
//                      document's file name, in cwd when that is its folder
//     process/write { handle, data }    to its standard input
//     process/close { handle }          end its standard input
//     process/kill  { handle }          stop it
//
//   Simplesaurus tells the add-on
//     process/output { handle, stream: "stdout" | "stderr", data }
//     process/exit   { handle, code: number | null, error? }
//
// A program stops when its add-on does. Its output comes in pieces as it is
// written, not in lines.

import type { Manifest, Program } from "./manifest";
import { ERRORS, RpcError } from "./protocol";

/** Where a program runs: its own home, or the open document's folder. */
export type Cwd = "home" | "document-folder";

export interface StartRequest {
  program: Program;
  args: string[];
  cwd: Cwd;
}

export interface Started {
  handle: string;
  /** The folder it runs in. */
  cwd: string;
  /** The open document's file name, when it runs in the document's folder. */
  document: string | null;
}

/** Starts, feeds and stops programs: the app's (addons.rs) or the command's
 *  (cli/programs.ts). Output and the end come back through `ProgramEvents`. */
export interface Runner {
  start(req: StartRequest): Promise<Started>;
  write(handle: string, data: string): Promise<void>;
  close(handle: string): Promise<void>;
  kill(handle: string): Promise<void>;
}

/** The most programs one add-on may have running at once. */
export const MAX_RUNNING = 8;
const MAX_ARGS = 256;
const MAX_ARG = 32 * 1024;
/** The most written to a program in one request. */
export const MAX_WRITE = 1024 * 1024;

/** The request checked against the add-on's addon.json: the program it
 *  names, its arguments and where it runs. Throws RpcError saying what is
 *  wrong. */
export function checkStart(manifest: Manifest, params: unknown, documentOpen: boolean): StartRequest {
  const p = (params ?? {}) as { program?: unknown; args?: unknown; cwd?: unknown };
  const bad = (m: string) => new RpcError(ERRORS.BAD_PARAMS, m);
  if (!manifest.programs.length) throw new RpcError(ERRORS.NOT_ALLOWED, "process/start needs programs in addon.json (add-on API 3)");
  const program = manifest.programs.find((x) => x.id === p.program);
  if (!program) throw new RpcError(ERRORS.NOT_ALLOWED, `${String(p.program)} isn't one of the programs in addon.json (${manifest.programs.map((x) => x.id).join(", ")})`);
  const args = p.args === undefined ? [] : p.args;
  if (!Array.isArray(args) || args.some((a) => typeof a !== "string")) throw bad("args must be a list of strings");
  if (args.length > MAX_ARGS) throw bad(`at most ${MAX_ARGS} args`);
  if (args.some((a: string) => a.length > MAX_ARG || a.includes("\0"))) throw bad("an arg is too long or holds a NUL");
  const cwd = p.cwd === undefined ? "home" : p.cwd;
  if (cwd !== "home" && cwd !== "document-folder") throw bad('cwd is "home" or "document-folder"');
  if (cwd === "document-folder") {
    if (!program.access.includes("document-folder")) throw new RpcError(ERRORS.NOT_ALLOWED, `${program.id} hasn't "document-folder" in its access in addon.json`);
    if (!documentOpen) throw new RpcError(ERRORS.NO_DOCUMENT, "no document is open");
  }
  return { program, args: args as string[], cwd };
}

/** The add-on's requests about programs, answered by `runner`; refused
 *  after `stopped()`. Counts what it has running. */
export function programHandlers(manifest: Manifest, runner: Runner, documentOpen: () => boolean) {
  const running = new Set<string>();
  const mine = (params: unknown) => {
    const h = (params as { handle?: unknown } | null)?.handle;
    if (typeof h !== "string" || !running.has(h)) throw new RpcError(ERRORS.BAD_PARAMS, "no such running program");
    return h;
  };
  return {
    /** A program of this add-on's ended (its exit was told). */
    ended: (handle: string) => void running.delete(handle),
    handlers: {
      "process/start": async (params: unknown): Promise<Started> => {
        const req = checkStart(manifest, params, documentOpen());
        if (running.size >= MAX_RUNNING) throw new RpcError(ERRORS.NOT_ALLOWED, `at most ${MAX_RUNNING} programs may run at once`);
        const started = await runner.start(req);
        running.add(started.handle);
        return started;
      },
      "process/write": async (params: unknown) => {
        const h = mine(params);
        const data = (params as { data?: unknown }).data;
        if (typeof data !== "string" || data.length > MAX_WRITE) throw new RpcError(ERRORS.BAD_PARAMS, "data must be a string of at most 1 MB");
        await runner.write(h, data);
        return {};
      },
      "process/close": async (params: unknown) => {
        await runner.close(mine(params));
        return {};
      },
      "process/kill": async (params: unknown) => {
        await runner.kill(mine(params));
        return {};
      },
    } as Record<string, (params: unknown) => unknown>,
  };
}

/** What the person is told an add-on's program may do, before it is on. */
export function describeProgram(p: Program): string {
  const what = p.file ? `${p.id} (in the add-on)` : `${p.command} (on this computer)`;
  const reach = p.access.includes("document-folder") ? ", and may read and change the files in the open document's folder" : "";
  return `${what}: ${p.why}${reach}`;
}
