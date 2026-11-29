// Code as a citable source: a line range of a file in a git repository,
// pinned to a commit, with a permalink to that commit on the repository's
// host. Follows the usual conventions for citing code: pin to a commit (not
// a branch), cite line ranges, use the host's own link format, and an
// APA-style "[Source code]" reference.

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import os from "node:os";
import fs from "node:fs";
import path from "node:path";

export interface CodeRef {
  /** Repository root, path inside it, commit, inclusive line range. */
  root: string;
  file: string;
  commit: string;
  from: number;
  to: number;
  /** The file differs from the commit (or isn't committed). */
  dirty: boolean;
  /** Web address of the repository, if it has a recognisable remote. */
  web: string | null;
  owner: string | null;
  year: string;
  /** A file outside git: pinned by a hash of its contents instead of a
   *  commit (`commit` is then ""). */
  local?: { sha256: string; modified: string; crate?: { name: string; version: string; path: string } };
}

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();

/** "a/b.py:10-20", "a/b.py#L10-L20", "a/b.py#L10-20" or plain "a/b.py". */
export function parseRef(ref: string, lines?: string): { file: string; from?: number; to?: number } {
  const m = /^(.*?)(?::(\d+)(?:-(\d+))?|#L(\d+)(?:-L?(\d+))?)$/.exec(ref);
  let file = ref;
  let a: string | undefined;
  let b: string | undefined;
  if (m && fs.existsSync(m[1])) [file, a, b] = [m[1], m[2] ?? m[4], m[3] ?? m[5]];
  if (lines) [a, b] = lines.split(/[-–]/);
  return { file, from: a ? Number(a) : undefined, to: b ? Number(b) : a ? Number(a) : undefined };
}

/** The web address of a git remote: ssh, scp-style or https forms. */
export function webOf(remote: string): string | null {
  const r = remote.trim().replace(/\.git$/, "");
  let m = /^(?:ssh:\/\/)?[^@/]+@([^:/]+)(?::\d+)?[:/](.+)$/.exec(r);
  if (m) return `https://${m[1]}/${m[2].replace(/^\/+/, "")}`;
  m = /^https?:\/\/(?:[^@/]+@)?([^/]+)\/(.+)$/.exec(r);
  return m ? `https://${m[1]}/${m[2]}` : null;
}

/** A permalink to the lines at the commit, in the host's format. GitHub
 *  writes ranges #L10-L20; GitLab (and most self-hosted forges) #L10-20. */
export function permalink(ref: CodeRef): string | null {
  if (ref.local?.crate) {
    const c = ref.local.crate;
    return `https://docs.rs/crate/${c.name}/${c.version}/source/${c.path.split("/").map(encodeURIComponent).join("/")}#${ref.from === ref.to ? ref.from : `${ref.from}-${ref.to}`}`;
  }
  if (!ref.web || ref.dirty) return null;
  const range = ref.from === ref.to ? `#L${ref.from}` : "";
  const enc = ref.file.split("/").map(encodeURIComponent).join("/");
  if (/^https:\/\/github\.com\//.test(ref.web)) {
    return `${ref.web}/blob/${ref.commit}/${enc}${range || `#L${ref.from}-L${ref.to}`}`;
  }
  return `${ref.web}/-/blob/${ref.commit}/${enc}${range || `#L${ref.from}-${ref.to}`}`;
}

/** `p` as the system itself spells it (links followed, Windows' short
 *  names made long); `p` as given if it can't be read. */
function realPath(p: string): string {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
}

/** Look up everything a citation of `file` lines from–to needs. */
export function codeRef(fileArg: string, from?: number, to?: number): { ref: CodeRef; text: string } {
  if (!fs.statSync(path.resolve(fileArg)).isFile()) throw new Error(`${fileArg} is not a file`);
  // The file and its repository each under the one name the system has for
  // them: a path given through a link (macOS's /tmp), or under Windows'
  // short spelling of a long folder name, isn't "inside" the folder git
  // names until both are spelt the same way.
  const abs = realPath(path.resolve(fileArg));
  const dir = path.dirname(abs);
  let root: string;
  try {
    root = realPath(git(dir, "rev-parse", "--show-toplevel"));
  } catch {
    return localRef(abs, from, to);
  }
  const file = path.relative(root, abs).split(path.sep).join("/");
  const commit = git(root, "rev-parse", "HEAD");
  const dirty = git(root, "status", "--porcelain", "--", file) !== "";
  let remote = "";
  try {
    remote = git(root, "remote", "get-url", "origin");
  } catch {
    /* no remote: no permalink */
  }
  const web = remote ? webOf(remote) : null;
  const owner = web ? web.split("/")[3] ?? null : null;
  const year = git(root, "log", "-1", "--format=%cd", "--date=format:%Y", "HEAD");

  const all = fs.readFileSync(abs, "utf8").split("\n");
  if (all[all.length - 1] === "") all.pop();
  const a = from ?? 1;
  const b = Math.min(to ?? all.length, all.length);
  if (!(a >= 1 && a <= b)) throw new Error(`${file} has ${all.length} lines; lines ${from}-${to} are out of range`);
  return { ref: { root, file, commit, from: a, to: b, dirty, web, owner, year }, text: all.slice(a - 1, b).join("\n") };
}

/** "regex-1.10.6/src/lib.rs" under ~/.cargo/registry/src/<index>/: the
 *  published crate, which docs.rs can show line by line. */
export function crateOf(abs: string): { name: string; version: string; path: string } | null {
  const m = /[\\/]registry[\\/]src[\\/][^\\/]+[\\/]([A-Za-z0-9_-]+?)-(\d+\.\d+\.\d+[^\\/]*)[\\/](.+)$/.exec(abs);
  return m ? { name: m[1], version: m[2], path: m[3].split(path.sep).join("/") } : null;
}

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** A file outside git (benchmark output, a downloaded crate): pinned by the
 *  SHA-256 of its contents, so a reader can tell whether it has changed. */
function localRef(abs: string, from?: number, to?: number): { ref: CodeRef; text: string } {
  const content = fs.readFileSync(abs);
  const all = content.toString("utf8").split("\n");
  if (all[all.length - 1] === "") all.pop();
  const a = from ?? 1;
  const b = Math.min(to ?? all.length, all.length);
  if (!(a >= 1 && a <= b)) throw new Error(`${abs} has ${all.length} lines; lines ${from}-${to} are out of range`);
  const modified = fs.statSync(abs).mtime;
  const crate = crateOf(abs);
  const home = os.homedir();
  const shown = crate ? crate.path : abs.startsWith(home + path.sep) ? `~/${path.relative(home, abs).split(path.sep).join("/")}` : abs;
  return {
    ref: {
      root: path.dirname(abs),
      file: shown,
      commit: "",
      from: a,
      to: b,
      dirty: false,
      web: null,
      owner: crate ? crate.name : null,
      // Cargo unpacks crates with fixed, meaningless timestamps.
      year: crate ? "n.d." : String(modified.getFullYear()),
      local: { sha256: crypto.createHash("sha256").update(content).digest("hex"), modified: localDay(modified), crate: crate ?? undefined },
    },
    text: all.slice(a - 1, b).join("\n"),
  };
}

/** The bibliography entry, APA-style:
 *  Owner (Year). *path*, lines A–B [Source code]. Commit `abc1234`. <permalink> */
export function codeEntry(ref: CodeRef, author?: string): string {
  const who = author || ref.owner || path.basename(ref.root);
  const lines = ref.from === ref.to ? `line ${ref.from}` : `lines ${ref.from}–${ref.to}`;
  // Prose files kept in a repository (design notes, READMEs) aren't code.
  const prose = /\.(md|markdown|txt|rst|adoc)$/i.test(ref.file);
  const label = [prose ? "" : "Source code", ref.dirty ? "with uncommitted changes" : ""].filter(Boolean).join(", ");
  const link = permalink(ref);
  if (ref.local) {
    const l = ref.local;
    const where = l.crate ? `${l.crate.name} ${l.crate.version} (crates.io)` : `Local file, modified ${l.modified}`;
    const what = l.crate ? "Source code" : prose ? "" : /\.(txt|log|csv|tsv|json|out)$/i.test(ref.file) ? "Data" : "Source code";
    return `${who} (${ref.year}). *${ref.file}*, ${lines}${what ? ` [${what}]` : ""}. ${where}, SHA-256 \`${l.sha256.slice(0, 12)}\`.${link ? ` <${link}>` : ""}`;
  }
  const repo = ref.web ? ref.web.replace(/^https:\/\//, "") : path.basename(ref.root);
  return `${who} (${ref.year}). *${ref.file}*, ${lines}${label ? ` [${label}]` : ""}. ${repo}, commit \`${ref.commit.slice(0, 10)}\`.${link ? ` <${link}>` : ""}`;
}

/** Line numbers for reading: "  120│ code". Quotes may include them; they
 *  are stripped before matching (see sources.ts). */
export function numbered(text: string, from: number): string {
  const lines = text.split("\n");
  const w = String(from + lines.length - 1).length;
  return lines.map((l, i) => `${String(from + i).padStart(w)}│ ${l}`).join("\n");
}

/** A commit as a source: its message and the files it changed (diffstat),
 *  with a link to the commit in the host's format. */
export function commitRef(repoPath: string, rev: string): { text: string; entry: string; url: string; title: string; sha: string } {
  const dir = fs.statSync(repoPath).isDirectory() ? repoPath : path.dirname(repoPath);
  let root: string;
  try {
    root = git(dir, "rev-parse", "--show-toplevel");
  } catch {
    throw new Error(`${repoPath} isn't in a git repository`);
  }
  let sha: string;
  try {
    sha = git(root, "rev-parse", "--verify", `${rev}^{commit}`);
  } catch {
    throw new Error(`no commit “${rev}” in ${root}`);
  }
  const [author, year, subject, ...body] = git(root, "show", "-s", "--format=%an%n%ad%n%s%n%b", "--date=format:%Y", sha).split("\n");
  // For a merge, what it brought in: the diff against its first parent.
  const stat = git(root, "show", "--stat", "--format=", "--diff-merges=first-parent", sha);
  let remote = "";
  try {
    remote = git(root, "remote", "get-url", "origin");
  } catch {
    /* no remote: no link */
  }
  const web = remote ? webOf(remote) : null;
  const url = web ? (/^https:\/\/github\.com\//.test(web) ? `${web}/commit/${sha}` : `${web}/-/commit/${sha}`) : `${root}@${sha}`;
  const repo = web ? web.replace(/^https:\/\//, "") : path.basename(root);
  const text = [`commit ${sha}`, `Author: ${author}`, "", subject, ...(body.join("\n").trim() ? ["", body.join("\n").trim()] : []), "", "Files changed:", stat].join("\n");
  const entry = `${author} (${year}). *${subject.replace(/\*/g, "")}* [Commit \`${sha.slice(0, 10)}\`]. ${repo}.${web ? ` <${url}>` : ""}`;
  return { text, entry, url, title: subject, sha };
}
