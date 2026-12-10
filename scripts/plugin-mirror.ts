// The Neovim plugin's own repository (RELEASING.md: The Neovim plugin).
//
// The plugin is written and tested here, in nvim/. Plugin managers install
// a repository's top folder, so each release copies nvim/ (and the licence)
// to a repository that holds nothing else, where the install line is the
// usual one: { "simplesaurus/simplesaurus.nvim" }. Nothing is edited there.
//
// Uses only types Node can strip, so publish.mjs runs it as it is;
// tests/plugin-mirror.test.ts runs it against repositories in a temp folder.

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** The folder that becomes the plugin repository's top folder, and the
 *  files from this repository's top folder that go with it. */
export const PLUGIN_DIR = "nvim";
export const PLUGIN_ALSO = ["LICENSE"];

const git = (cwd: string, args: string[], input?: Uint8Array) =>
  execFileSync("git", args, { cwd, input, maxBuffer: 256 * 1024 * 1024, stdio: ["pipe", "pipe", "pipe"] });

/** Make `remote`'s main branch hold the plugin as it is at `ref` of the
 *  repository in `root`, committed as `version` and tagged v`version`.
 *  Takes committed files only, so nothing uncommitted is published.
 *  Returns "unchanged" (and pushes nothing) when the plugin is as it was at
 *  the last release. Never rewrites what is there: a new commit on top. */
export function mirrorPlugin(o: { root: string; ref: string; remote: string; version: string }): "pushed" | "unchanged" {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "simplesaurus-plugin-"));
  try {
    const repo = path.join(work, "repo");
    git(work, ["clone", "--quiet", o.remote, repo]);
    // (A repository with nothing in it yet has no main to start from.)
    const has = git(repo, ["branch", "-r", "--list", "origin/main"]).toString().trim() !== "";
    git(repo, ["checkout", "--quiet", "-B", "main", ...(has ? ["origin/main"] : [])]);
    for (const f of fs.readdirSync(repo)) if (f !== ".git") fs.rmSync(path.join(repo, f), { recursive: true, force: true });
    execFileSync("tar", ["-x", "-C", repo], { input: git(o.root, ["archive", "--format=tar", `${o.ref}:${PLUGIN_DIR}`]) });
    for (const f of PLUGIN_ALSO) fs.writeFileSync(path.join(repo, f), git(o.root, ["show", `${o.ref}:${f}`]));
    git(repo, ["add", "--all"]);
    if (!git(repo, ["status", "--porcelain"]).toString().trim()) return "unchanged";
    const from = git(o.root, ["rev-parse", "--short", `${o.ref}^{commit}`]).toString().trim();
    git(repo, ["commit", "--quiet", "-m", `Simplesaurus ${o.version} (${from})`]);
    const tag = `v${o.version}`;
    const tagged = git(repo, ["tag", "-l", tag]).toString().trim() !== "";
    if (!tagged) git(repo, ["tag", tag]);
    git(repo, ["push", "--quiet", "--no-follow-tags", "origin", "main:main", ...(tagged ? [] : [`refs/tags/${tag}:refs/tags/${tag}`])]);
    return "pushed";
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}
