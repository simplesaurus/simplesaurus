// A document in the organisation's shared folder as a source: the version
// of it in the folder's history (`.simplesaurus/org.git`, work tree
// `<library>/<organisation's folder>/`, as src-tauri/src/history.rs keeps
// it). Changes not yet committed are committed first, as the app does
// (history.rs `pin`), so the version cited is one every member can open
// in the folder's history once it syncs. Only the cited file goes into
// that commit; the app commits the rest as usual.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export interface PinnedVersion { commit: string; author: string; time: number; text: string }

/** Write a history's git settings again with nothing in them but where it
 *  syncs and what its disk is like: the repository is in the library folder,
 *  which may have come from someone else, and git runs programs its settings
 *  name. (The app's `plain_config`, src-tauri/src/sync.rs, does the same.) */
export function plainConfig(gitDir: string): void {
  const file = path.join(gitDir, "config");
  const get = (...args: string[]) => {
    try {
      return execFileSync("git", ["config", "--file", file, "--no-includes", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    } catch {
      return "";
    }
  };
  let text = "[core]\n\trepositoryformatversion = 0\n";
  for (const k of ["bare", "filemode", "ignorecase", "precomposeunicode", "symlinks"]) {
    const v = get("--type=bool", "--get", `core.${k}`);
    if (v) text += `\t${k} = ${v}\n`;
  }
  const url = get("--get", "remote.origin.url");
  // eslint-disable-next-line no-control-regex
  if (url && !/[\x00-\x1f]/.test(url)) text += `[remote "origin"]\n\turl = "${url.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n`;
  fs.rmSync(path.join(gitDir, "commondir"), { force: true });
  if (fs.readFileSync(file, "utf8") !== text) fs.writeFileSync(file, text);
}

/** The version of `rel` (a path inside the organisation's folder `org`) to
 *  cite: its uncommitted changes committed first by `author`, then the
 *  commit that last changed it. `title` names it in a new commit's message. */
export function pinOrgVersion(lib: string, org: string, rel: string, author: string, title: string): PinnedVersion {
  const gitDir = path.join(lib, ".simplesaurus", "org.git");
  if (!fs.existsSync(path.join(gitDir, "HEAD")))
    throw new Error(`the organisation's folder has no history on this computer yet. Open Simplesaurus (it starts the history when it syncs the folder), then try again`);
  plainConfig(gitDir);
  const name = author.trim() || "Simplesaurus";
  const env: NodeJS.ProcessEnv = { ...process.env, GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: "simplesaurus@localhost", GIT_COMMITTER_NAME: name, GIT_COMMITTER_EMAIL: "simplesaurus@localhost" };
  for (const k of ["GIT_AUTHOR_DATE", "GIT_COMMITTER_DATE", "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE"]) delete env[k];
  const git = (...args: string[]) =>
    execFileSync("git", ["--git-dir", gitDir, "--work-tree", path.join(lib, org), "-c", "core.quotepath=off", "-c", `core.hooksPath=${process.platform === "win32" ? "NUL" : "/dev/null"}`, ...args], { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 });
  const ok = (...args: string[]) => {
    try {
      git(...args);
      return true;
    } catch {
      return false;
    }
  };
  if (git("status", "--porcelain", "--", rel).trim()) {
    const known = ok("cat-file", "-e", `HEAD:${rel}`);
    const line = `${known ? "Edited" : "Created"} ${title}`;
    git("add", "--", rel);
    git("-c", "commit.gpgsign=false", "commit", "-q", "--no-verify", "-m", `${line}\n\n${line}\n`, "--", rel);
  }
  const [commit, who, at] = git("log", "-1", "--format=%H%x00%an%x00%at", "--", rel).trim().split("\0");
  if (!commit) throw new Error(`${org}/${rel} isn't in the organisation's history`);
  return { commit, author: who, time: Number(at) * 1000, text: git("cat-file", "blob", `${commit}:${rel}`) };
}
