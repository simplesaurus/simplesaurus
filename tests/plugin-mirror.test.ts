// Copying the Neovim plugin to its own repository at a release
// (scripts/plugin-mirror.ts), against repositories in a temp folder.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { PLUGIN_ALSO, PLUGIN_DIR, mirrorPlugin } from "../scripts/plugin-mirror";

const WHO = { GIT_AUTHOR_NAME: "Test", GIT_AUTHOR_EMAIL: "test@example.com", GIT_COMMITTER_NAME: "Test", GIT_COMMITTER_EMAIL: "test@example.com" };
const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();

let tmp: string, app: string, remote: string;
const before = { ...process.env };

const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(app, file)), { recursive: true });
  fs.writeFileSync(path.join(app, file), text);
};
const commit = (message: string) => {
  git(app, "add", "--all");
  git(app, "commit", "--quiet", "-m", message);
};
/** The plugin repository's files at main, with their text. */
const published = () =>
  Object.fromEntries(
    git(remote, "ls-tree", "-r", "--name-only", "main")
      .split("\n")
      .map((f) => [f, git(remote, "show", `main:${f}`)]),
  );

beforeAll(() => {
  Object.assign(process.env, WHO);
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "plugin-mirror-test-"));
  app = path.join(tmp, "app");
  remote = path.join(tmp, "plugin.git");
  fs.mkdirSync(app);
  git(tmp, "init", "--quiet", "--bare", remote);
  git(app, "init", "--quiet", "-b", "main");
  write("LICENSE", "the licence");
  write("src/app.ts", "the app");
  write("nvim/README.md", "the plugin");
  write("nvim/lua/simplesaurus/init.lua", "return {}");
  write("nvim/old.lua", "to be removed");
  commit("first");
});

afterAll(() => {
  process.env = before;
  fs.rmSync(tmp, { recursive: true, force: true });
});

describe("the Neovim plugin's own repository", () => {
  it("is what a plugin manager installs: the plugin's folder at the top", () => {
    expect(fs.existsSync(path.join(import.meta.dirname, "..", PLUGIN_DIR, "plugin", "simplesaurus.lua"))).toBe(true);
    for (const f of PLUGIN_ALSO) expect(fs.existsSync(path.join(import.meta.dirname, "..", f))).toBe(true);
  });

  it("gets the plugin and the licence, and nothing else of the app, in a repository with nothing in it yet", () => {
    expect(mirrorPlugin({ root: app, ref: "HEAD", remote, version: "1.0.0" })).toBe("pushed");
    expect(published()).toEqual({ LICENSE: "the licence", "README.md": "the plugin", "lua/simplesaurus/init.lua": "return {}", "old.lua": "to be removed" });
    expect(git(remote, "tag", "-l")).toBe("v1.0.0");
    expect(git(remote, "log", "-1", "--format=%s", "main")).toBe(`Simplesaurus 1.0.0 (${git(app, "rev-parse", "--short", "HEAD")})`);
  });

  it("is left alone by a release that didn't change the plugin", () => {
    write("src/app.ts", "the app, changed");
    commit("the app only");
    const head = git(remote, "rev-parse", "main");
    expect(mirrorPlugin({ root: app, ref: "HEAD", remote, version: "1.0.1" })).toBe("unchanged");
    expect(git(remote, "rev-parse", "main")).toBe(head);
    expect(git(remote, "tag", "-l")).toBe("v1.0.0");
  });

  it("takes changes and removals as a new commit on top, from what is committed", () => {
    fs.rmSync(path.join(app, "nvim/old.lua"));
    write("nvim/README.md", "the plugin, changed");
    commit("the plugin");
    write("nvim/README.md", "not committed");
    const head = git(remote, "rev-parse", "main");
    expect(mirrorPlugin({ root: app, ref: "HEAD", remote, version: "1.1.0" })).toBe("pushed");
    expect(published()).toEqual({ LICENSE: "the licence", "README.md": "the plugin, changed", "lua/simplesaurus/init.lua": "return {}" });
    expect(git(remote, "rev-parse", "main~1")).toBe(head);
    expect(git(remote, "tag", "-l").split("\n")).toEqual(["v1.0.0", "v1.1.0"]);
  });

  it("copies a tag's plugin, not the checkout's", () => {
    git(app, "tag", "v1.1.0");
    git(app, "checkout", "--quiet", "nvim/README.md");
    write("nvim/README.md", "after the tag");
    commit("after the tag");
    expect(mirrorPlugin({ root: app, ref: "v1.1.0", remote, version: "1.1.0" })).toBe("unchanged");
  });
});
