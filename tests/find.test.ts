// simplesaurus search, and the documents an unknown name was probably
// meant to be (cli/find.ts).
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { excerpt, nearestDocs, searchDocs } from "../cli/find";

const DOCS = [
  { id: "Work/sync-plan.md", title: "Sync plan", text: "---\ntags: [remote]\n---\n# Sync plan\n\nKeep private folders out of the remote.\n\nThe Remote is a git server.\n\n<!-- simplesaurus:diagram flow 3f9a1c07\nprivate -> remote\n-->\n" },
  { id: "diary.md", title: "Diary", text: "# Diary\n\nThe remote is slow. Private thoughts.\n" },
  { id: "caching-notes.md", title: "Caching notes", text: "# Caching notes\n\nValkey keeps data in memory.\n" },
];

describe("searching the library", () => {
  it("finds the lines with every word, in any order and case, with the file's line numbers", () => {
    const found = searchDocs(DOCS, "Private remote");
    expect(found.map((f) => [f.id, f.count])).toEqual([["diary.md", 1], ["Work/sync-plan.md", 1]]);
    expect(found[1].lines).toEqual([{ line: 6, text: "Keep private folders out of the remote." }]);
    // Hidden blocks and front matter aren't what a document says.
    expect(searchDocs(DOCS, "remote").find((f) => f.id === "Work/sync-plan.md")!.count).toBe(2);
  });

  it("puts a title that has the words first, takes quotes as a phrase, and finds nothing for nothing", () => {
    expect(searchDocs(DOCS, "sync").map((f) => [f.id, f.inTitle])).toEqual([["Work/sync-plan.md", true]]);
    expect(searchDocs(DOCS, '"remote is"').map((f) => f.id)).toEqual(["diary.md", "Work/sync-plan.md"]);
    expect(searchDocs(DOCS, '"remote is slow"').map((f) => f.id)).toEqual(["diary.md"]);
    expect(searchDocs(DOCS, "valkey remote")).toEqual([]);
    expect(searchDocs(DOCS, "  ")).toEqual([]);
  });

  it("cuts a long line around what was found", () => {
    const line = `${"word ".repeat(60)}needle ${"more ".repeat(60)}`.trim();
    const cut = excerpt(line, "needle", 80);
    expect(cut).toContain("needle");
    expect(cut.length).toBeLessThanOrEqual(82);
    expect(cut.startsWith("…") && cut.endsWith("…")).toBe(true);
    expect(excerpt("short", "x")).toBe("short");
  });
});

describe("a name that isn't a document", () => {
  it("is offered the documents it was probably meant to be, nearest first", () => {
    expect(nearestDocs("sync", DOCS).map((d) => d.id)).toEqual(["Work/sync-plan.md"]);
    expect(nearestDocs("caching-note", DOCS).map((d) => d.id)).toEqual(["caching-notes.md"]);
    expect(nearestDocs("notes on caching", DOCS).map((d) => d.id)).toEqual(["caching-notes.md"]);
    expect(nearestDocs("quarterly budget", DOCS)).toEqual([]);
  });
});

describe("from the command line", () => {
  let bundle = "";
  beforeAll(() => {
    bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
    buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
  });

  it("search lists documents and lines, and an unknown name says what was meant", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
    const lib = path.join(home, "lib");
    fs.mkdirSync(homeFor(home).config, { recursive: true });
    fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
    for (const d of DOCS) {
      fs.mkdirSync(path.dirname(path.join(lib, d.id)), { recursive: true });
      fs.writeFileSync(path.join(lib, d.id), d.text);
    }
    const run = (...args: string[]) => {
      const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8" });
      return { out: r.stdout, err: r.stderr, code: r.status };
    };
    expect(run("search", "private", "remote").out).toBe("diary.md\tDiary\t1 line\n  3: The remote is slow. Private thoughts.\nWork/sync-plan.md\tSync plan\t1 line\n  6: Keep private folders out of the remote.\n");
    expect(run("search", "remote", "--folder", "Work").out.split("\n")[0]).toBe("Work/sync-plan.md\tSync plan\t2 lines");
    const none = run("search", "budget");
    expect([none.out, none.code]).toEqual(["", 0]);
    expect(none.err).toContain("Nothing in 3 documents");
    const missing = run("read", "caching");
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain("Did you mean:\n  caching-notes.md\tCaching notes");
    expect(run("read", "quarterly").err).toContain("simplesaurus search");
  });
});
