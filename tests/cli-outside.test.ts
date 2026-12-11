// The command on a Markdown file that isn't in the library: read and changed
// where it is, under its own name, as the app opens such a file
// (src-tauri/src/outside.rs). What is the library's (folders, the trash,
// sharing, sync) is refused for it.
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  copyBundle(bundle);
});

function setup() {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-")));
  const lib = path.join(home, "lib");
  const { env, config } = homeFor(home);
  fs.mkdirSync(config, { recursive: true });
  fs.writeFileSync(path.join(config, "config.json"), JSON.stringify({ library: lib }));
  fs.mkdirSync(path.join(lib, ".trash"), { recursive: true });
  fs.writeFileSync(path.join(lib, "the-plan.md"), "# The plan\n\nText.\n");
  fs.writeFileSync(path.join(lib, ".trash", "gone.md"), "# Gone\n");
  const project = path.join(home, "project");
  fs.mkdirSync(project);
  const file = path.join(project, "README.md");
  fs.writeFileSync(file, "# My project\n\nWhat it does.\n\n## Install\n\nRun it.\n");
  const run = (args: string[], o: { input?: string; cwd?: string } = {}) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env, input: o.input ?? "", cwd: o.cwd ?? home, encoding: "utf8" });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const libraryFiles = () => (fs.readdirSync(lib, { recursive: true }) as string[]).sort();
  return { home, lib, project, file, run, libraryFiles };
}

describe("a Markdown file outside the library", () => {
  it("is read by its path, absolute or relative", () => {
    const s = setup();
    expect(s.run(["read", s.file]).out).toContain("What it does.");
    expect(s.run(["outline", "README.md"], { cwd: s.project }).out).toContain("Install");
    expect(s.run(["export", s.file]).out).toContain("# My project");
    expect(s.run(["check", s.file]).code).toBe(0);
  });

  it("is changed where it is, and the library is left as it was", () => {
    const s = setup();
    // (Any command makes the library's Templates folder the first time.)
    s.run(["list"]);
    const before = s.libraryFiles();
    const added = s.run(["append", s.file], { input: "## Licence\n\nMIT.\n" });
    expect(added.err).toBe("");
    expect(added.out.trim()).toBe(s.file);
    expect(fs.readFileSync(s.file, "utf8")).toContain("## Licence\n\nMIT.\n");
    expect(s.run(["note", s.file, "--on=Run it.", "--text=Say how."]).code).toBe(0);
    expect(s.run(["review", s.file]).out).toContain("Say how.");
    expect(s.run(["diagram", "flow", "--into", s.file], { input: "A -> B\n" }).code).toBe(0);
    expect(fs.readFileSync(s.file, "utf8")).toContain("── source ──");
    expect(fs.readdirSync(s.project)).toEqual(["README.md"]);
    expect(s.libraryFiles()).toEqual(before);
  });

  it("keeps its name when its title changes, where a library document is renamed", () => {
    const s = setup();
    expect(s.run(["write", s.file], { input: "# Another name\n\nText.\n" }).out.trim()).toBe(s.file);
    expect(fs.readdirSync(s.project)).toEqual(["README.md"]);
    expect(fs.readFileSync(s.file, "utf8")).toContain("# Another name");
    expect(s.run(["write", "the-plan"], { input: "# The new plan\n\nText.\n" }).out.trim()).toBe("the-new-plan.md");
  });

  it("is refused what only the library's documents have, and says how to bring it in", () => {
    const s = setup();
    const text = fs.readFileSync(s.file, "utf8");
    for (const args of [["move", s.file, "--to", ""], ["delete", s.file], ["open", s.file], ["share", s.file], ["sync", s.file, "off"]]) {
      const r = s.run(args);
      expect(r.code, args.join(" ")).toBe(1);
      expect(r.err, args.join(" ")).toContain("isn't in the library");
      expect(r.err).toContain("simplesaurus new --stdin <");
    }
    expect(fs.readFileSync(s.file, "utf8")).toBe(text);
    expect(fs.existsSync(path.join(s.lib, ".simplesaurus-open"))).toBe(false);
  });

  it("is a Markdown file that exists: nothing else is taken for one", () => {
    const s = setup();
    fs.writeFileSync(path.join(s.project, "notes.txt"), "plain\n");
    expect(s.run(["read", path.join(s.project, "notes.txt")]).err).toContain("no document");
    expect(s.run(["read", path.join(s.project, "missing.md")]).err).toContain("no document");
    // A file in the library that isn't one of its documents isn't "outside".
    expect(s.run(["read", path.join(s.lib, ".trash", "gone.md")]).err).toContain("no document");
    // A library document by its path is the library's still.
    expect(s.run(["write", path.join(s.lib, "the-plan.md")], { input: "# Renamed\n\nText.\n" }).out.trim()).toBe("renamed.md");
  });
});

describe("simplesaurus home --json", () => {
  it("gives the library at a glance: what is waiting in each document, the folders, and the files opened from outside", () => {
    const s = setup();
    fs.mkdirSync(path.join(s.lib, "Work", "Notes"), { recursive: true });
    fs.writeFileSync(path.join(s.lib, "Work", "plan.md"), "# Plan\n\nRedis is fast.\n");
    expect(s.run(["note", "Work/plan.md", "--on=fast", "--text=How fast?"]).code).toBe(0);
    expect(s.run(["suggest", "Work/plan.md", "--replace=Redis", "--with=Valkey"]).code).toBe(0);
    const config = path.dirname(fs.readdirSync(s.home, { recursive: true, withFileTypes: true }).filter((e) => e.name === "config.json").map((e) => path.join(e.parentPath, e.name))[0]!);
    fs.writeFileSync(path.join(config, "other-files.json"), JSON.stringify([s.file, path.join(s.project, "gone.md")]));
    const home = JSON.parse(s.run(["home", "--json"]).out);
    expect(home.library).toBe(s.lib);
    expect(home.docs.find((d: { id: string }) => d.id === "Work/plan.md")).toMatchObject({ title: "Plan", notes: 1, suggestions: 1, decisions: 0 });
    expect(home.docs.find((d: { id: string }) => d.id === "the-plan.md")).toMatchObject({ notes: 0, suggestions: 0, decisions: 0 });
    expect(home.folders).toEqual([{ path: "Work", documents: 1 }, { path: "Work/Notes", documents: 0 }]);
    // (A listed file that is gone is left out.)
    expect(home.other).toEqual([{ file: s.file, title: "My project" }]);
  });
});

describe("a note on words in a code block", () => {
  it("is a quote under the block, numbered and resolved like any note, and the code is never changed", () => {
    const s = setup();
    const code = "```rust\nstruct SiteFetcher {\n\n    url: String,\n}\n```";
    fs.writeFileSync(path.join(s.lib, "code.md"), `# Code\n\nThe fetcher is fast.\n\n${code}\n\nAfter.\n`);
    const file = () => fs.readFileSync(path.join(s.lib, "code.md"), "utf8");
    expect(s.run(["note", "code.md", "--on=SiteFetcher", "--text=Rename this?"]).code).toBe(0);
    expect(file()).toBe(`# Code\n\nThe fetcher is fast.\n\n${code}\n\n> **Note on “SiteFetcher”:** Rename this?\n\nAfter.\n`);
    expect(s.run(["note", "code.md", "--on=url: String", "--text=A Url type?"]).code).toBe(0);
    expect(s.run(["note", "code.md", "--on=fast", "--text=How fast?"]).code).toBe(0);
    expect(file()).toContain(`${code}\n\n> **Note on “SiteFetcher”:** Rename this?\n\n> **Note on “url: String”:** A Url type?\n\nAfter.`);
    expect(s.run(["review", "code.md"]).out.trim().split("\n")).toEqual([
      "1  note on “fast”: How fast?",
      "2  note on “SiteFetcher”: Rename this?",
      "3  note on “url: String”: A Url type?",
    ]);
    // (Not reported as a quote whose words can't be found.)
    expect(s.run(["check", "code.md"]).out + s.run(["check", "code.md"]).err).not.toContain("stale");
    expect(s.run(["review", "code.md", "resolve", "2"]).code).toBe(0);
    expect(file()).toContain(`${code}\n\n> **Note on “url: String”:** A Url type?\n\nAfter.`);
    expect(file()).not.toContain("SiteFetcher”");
    const missing = s.run(["note", "code.md", "--on=NoSuchWords", "--text=x"]);
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain("in a code block the words must be on one line");
  });
});
