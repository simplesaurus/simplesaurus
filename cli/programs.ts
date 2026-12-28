// The programs an add-on starts, from the simplesaurus command
// (src/addons/programs.ts says what they may do). The app does the same in
// addons.rs (`program_launch`), and both are tried against a program that
// tries to get out (tests/addons-programs.test.ts).
//
// Each runs in a sandbox of its own:
//   Linux   bubblewrap: the computer's folders read-only, every home folder
//           and /run/user (where a session's keys and sockets are) hidden,
//           an empty /tmp, the add-on's folders read-only, and only its own
//           home (and the document's folder, with that access) writable; no
//           network unless allowed.
//   Mac     sandbox-exec with a profile saying the same.
//   Windows none yet, so programs aren't started there.

import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { Program } from "../src/addons/manifest";
import type { Runner, StartRequest, Started } from "../src/addons/programs";

/** The folders a command is looked for in: the computer's own, never a home. */
export function systemPath(platform: NodeJS.Platform = process.platform): string[] {
  const linux = ["/usr/local/bin", "/usr/bin", "/bin", "/usr/local/sbin", "/usr/sbin", "/sbin"];
  return platform === "darwin" ? ["/opt/homebrew/bin", "/opt/local/bin", ...linux] : linux;
}

/** The program to run and the words before its arguments: a script is run
 *  with the interpreter its #! line names, since a package may not keep the
 *  file's "can be run" mark. */
export function resolveProgram(program: Program, addonDir: string, platform: NodeJS.Platform = process.platform): string[] {
  if (program.command) {
    for (const d of systemPath(platform)) {
      const p = path.join(d, program.command);
      if (fs.existsSync(p)) return [p];
    }
    throw new Error(`${program.command} isn't installed on this computer (looked in ${systemPath(platform).join(", ")})`);
  }
  const file = path.join(addonDir, program.file!);
  if (!fs.existsSync(file)) throw new Error(`its program ${program.file} isn't in the add-on`);
  const head = Buffer.alloc(256);
  const fd = fs.openSync(file, "r");
  const n = fs.readSync(fd, head, 0, 256, 0);
  fs.closeSync(fd);
  const first = head.subarray(0, n).toString("utf8").split("\n")[0] ?? "";
  if (!first.startsWith("#!")) return [file];
  const [interp, ...rest] = first.slice(2).trim().split(/\s+/);
  if (!interp || !path.isAbsolute(interp)) throw new Error(`its program ${program.file} names no interpreter on its #! line`);
  return [interp, ...rest.slice(0, 1), file];
}

export interface Launch {
  file: string;
  args: string[];
  env: Record<string, string>;
  /** Where it starts, for sandboxes that don't set it themselves. */
  cwd: string;
}

/** A program's home: beside the add-ons' data folders, never inside one. */
export const programHome = (config: string, id: string) => path.join(config, "addon-programs", id);

export interface Box {
  platform: NodeJS.Platform;
  addonDir: string;
  /** The add-on's data folder, read-only. */
  data: string;
  /** The program's own home, its only writable folder but the document's. */
  own: string;
  /** The open document's folder, when the program may use it. */
  docFolder: string | null;
  network: boolean;
  cwd: string;
  /** The home folder to hide (the person's). */
  home: string;
}

/** The program's environment: none of the person's. */
export function programEnv(box: Box, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const tmp = path.join(box.own, "tmp");
  const env: Record<string, string> = { PATH: systemPath(box.platform).join(":"), HOME: box.own, TMPDIR: tmp, TERM: "dumb" };
  const user = (() => {
    try {
      return os.userInfo().username;
    } catch {
      return "";
    }
  })();
  if (user) Object.assign(env, { USER: user, LOGNAME: user });
  for (const k of ["LANG", "LC_ALL", "TZ"]) if (from[k]) env[k] = from[k]!;
  return env;
}

const BWRAP = ["/usr/bin/bwrap", "/usr/local/bin/bwrap", "/bin/bwrap"];

/** The system's own folders at the top of the disk. Any other there may be
 *  someone's files: a second drive at /data, /srv. */
const SYSTEM = ["bin", "boot", "dev", "etc", "gnu", "lib", "lib32", "lib64", "libx32", "nix", "opt", "proc", "run", "sbin", "snap", "sys", "tmp", "usr", "var"];
const notTheSystems = (): string[] =>
  fs
    .readdirSync("/", { withFileTypes: true })
    .filter((d) => d.isDirectory() && !SYSTEM.includes(d.name))
    .map((d) => `/${d.name}`)
    .sort();

/** bubblewrap's arguments for `cmd` in `box`. `others`: the folders at the
 *  top of the disk that aren't the system's. */
export function bwrapArgs(box: Box, cmd: string[], exists: (p: string) => boolean = fs.existsSync, others: string[] = notTheSystems()): string[] {
  const a = ["--die-with-parent", "--new-session", "--unshare-all", ...(box.network ? ["--share-net"] : [])];
  a.push("--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp");
  // Everyone's files, and a session's keys and sockets (D-Bus, the keyring).
  const hide = ["/home", "/root", "/run/user", "/media", "/mnt", "/var/home"];
  if (box.home && box.home !== "/" && !hide.some((h) => box.home === h || box.home.startsWith(h + "/"))) hide.push(box.home);
  for (const h of others) if (!hide.includes(h)) hide.push(h);
  for (const h of hide) if (exists(h)) a.push("--tmpfs", h);
  a.push("--ro-bind", box.addonDir, box.addonDir, "--ro-bind", box.data, box.data, "--bind", box.own, box.own);
  if (box.docFolder) a.push("--bind", box.docFolder, box.docFolder);
  a.push("--chdir", box.cwd, "--", ...cmd);
  return a;
}

/** A string in a sandbox profile. */
const sb = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

/** sandbox-exec's profile for `box` (a Mac). Later rules win. */
export function macProfile(box: Box): string {
  const own = [box.addonDir, box.data, box.own, ...(box.docFolder ? [box.docFolder] : [])];
  const writable = [box.own, ...(box.docFolder ? [box.docFolder] : [])];
  return [
    "(version 1)",
    "(allow default)",
    "(deny file-write*)",
    `(allow file-write* (subpath "/dev") ${writable.map((p) => `(subpath ${sb(p)})`).join(" ")})`,
    // /private/var/folders: each person's temporary files and caches; /private/tmp: everyone's.
    '(deny file-read* (subpath "/Users") (subpath "/Volumes") (subpath "/private/var/root") (subpath "/private/var/folders") (subpath "/private/tmp"))',
    `(allow file-read* ${own.map((p) => `(subpath ${sb(p)})`).join(" ")})`,
    "(allow file-read-metadata)",
    ...(box.network ? [] : ["(deny network-outbound (remote ip))", "(deny network-inbound (local ip))"]),
  ].join("\n");
}

/** How to start `cmd` in `box` on this computer, or why it can't be. */
export function launch(box: Box, cmd: string[], exists: (p: string) => boolean = fs.existsSync): Launch {
  const env = programEnv(box);
  if (box.platform === "linux") {
    const bwrap = BWRAP.find(exists);
    if (!bwrap) throw new Error("starting programs needs bubblewrap, which keeps them in a sandbox: install it (on Ubuntu or Debian: sudo apt install bubblewrap)");
    return { file: bwrap, args: bwrapArgs(box, cmd, exists), env, cwd: box.cwd };
  }
  if (box.platform === "darwin") return { file: "/usr/bin/sandbox-exec", args: ["-p", macProfile(box), ...cmd], env, cwd: box.cwd };
  throw new Error("add-ons can't start programs on this system yet: there is no sandbox for them here");
}

/** Where the program's output and end go. */
export interface ProgramEvents {
  output: (handle: string, stream: "stdout" | "stderr", data: string) => void;
  exit: (handle: string, code: number | null, error?: string) => void;
}

/** The command's runner: programs started with `launch`, stopped with the add-on. */
export class CliRunner implements Runner {
  private readonly children = new Map<string, ReturnType<typeof spawn>>();

  constructor(
    private readonly addon: { dir: string; data: string; own: string; network: boolean },
    /** The open document's file, if there is one. */
    private readonly docFile: () => string | null,
    private readonly events: ProgramEvents,
  ) {}

  async start(req: StartRequest): Promise<Started> {
    const doc = this.docFile();
    const docFolder = doc ? fs.realpathSync(path.dirname(doc)) : null;
    fs.mkdirSync(path.join(this.addon.own, "tmp"), { recursive: true });
    const own = fs.realpathSync(this.addon.own);
    const cwd = req.cwd === "document-folder" ? docFolder! : own;
    const box: Box = {
      platform: process.platform,
      // Their real paths, as the profile's are matched to (a Mac's /var is /private/var).
      addonDir: fs.realpathSync(this.addon.dir),
      data: fs.existsSync(this.addon.data) ? fs.realpathSync(this.addon.data) : this.addon.data,
      own,
      docFolder: req.program.access.includes("document-folder") ? docFolder : null,
      network: this.addon.network,
      cwd,
      home: os.homedir(),
    };
    const l = launch(box, [...resolveProgram(req.program, this.addon.dir), ...req.args]);
    const handle = randomUUID();
    const child = spawn(l.file, l.args, { env: l.env, cwd: l.cwd, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.children.set(handle, child);
    for (const stream of ["stdout", "stderr"] as const) {
      child[stream]!.setEncoding("utf8");
      child[stream]!.on("data", (d: string) => this.events.output(handle, stream, d));
    }
    child.stdin!.on("error", () => {});
    let ended = false;
    const end = (code: number | null, error?: string) => {
      if (ended) return;
      ended = true;
      this.children.delete(handle);
      this.events.exit(handle, code, error);
    };
    child.on("error", (e) => end(null, e.message));
    child.on("close", (code) => end(code));
    return { handle, cwd, document: req.cwd === "document-folder" && doc ? path.basename(doc) : null };
  }

  async write(handle: string, data: string) {
    this.children.get(handle)?.stdin?.write(data);
  }

  async close(handle: string) {
    this.children.get(handle)?.stdin?.end();
  }

  async kill(handle: string) {
    this.children.get(handle)?.kill("SIGTERM");
  }

  /** Stop every program (the add-on is stopping). */
  stopAll() {
    for (const c of this.children.values()) c.kill("SIGKILL");
    this.children.clear();
  }
}
