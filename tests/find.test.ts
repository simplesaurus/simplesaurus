// simplesaurus search, and the documents an unknown name was probably
// meant to be (cli/find.ts).
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { brokenLinks, byFolder, excerpt, nearestDocs, searchDocs, searchLibrary } from "../cli/find";
import { helpFor, pageOf, wrongFlags } from "../cli/args";

const DOCS = [
  { id: "Work/sync-plan.md", title: "Sync plan", text: "---\ntags: [remote]\n---\n# Sync plan\n\nKeep private folders out of the remote.\n\nThe Remote is a git server.\n\n<!-- simplesaurus:diagram flow 3f9a1c07\nprivate -> remote\n-->\n" },
  { id: "diary.md", title: "Diary", text: "# Diary\n\nThe remote is slow. Private thoughts.\n" },
  { id: "caching-notes.md", title: "Caching notes", text: "# Caching notes\n\nValkey keeps data in memory.\n" },
];

describe("searching the library", () => {
  it("a drawing made by hand has no words: not found, not counted, and lines after it keep their numbers", () => {
    const text = "# T\n\n```drawing\n⢀⡜\n── source ──\npen black 5: 1,2 3,4\n```\n\nBlack after.\n";
    const [found] = searchDocs([{ id: "a.md", title: "T", text }], "black");
    expect(found!.lines.map((l) => [l.line, l.text])).toEqual([[9, "Black after."]]);
    expect(found!.words).toBe(3);
    expect(searchDocs([{ id: "a.md", title: "T", text }], "pen")).toEqual([]);
    // One never closed, and a block of another kind.
    expect(searchDocs([{ id: "a.md", title: "T", text: text.slice(0, 60) }], "pen")).toEqual([]);
    expect(searchDocs([{ id: "a.md", title: "T", text: text.replace("drawing", "flow") }], "pen")).toHaveLength(1);
  });

  it("finds the lines with every word, in any order and case, with the file's line numbers", () => {
    const found = searchDocs(DOCS, "Private remote");
    expect(found.map((f) => [f.id, f.count])).toEqual([["diary.md", 1], ["Work/sync-plan.md", 1]]);
    expect(found[1]!.lines).toEqual([{ line: 6, text: "Keep private folders out of the remote.", heading: "Sync plan" }]);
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

  it("finds words that are in different lines, after those with them in one, and says which word nothing has", () => {
    const docs = [
      { id: "a.md", title: "Deploying", text: "# Deploying\n\nWe ship on Tuesdays.\n\n## Undo\n\nRun revert.\n", modified: 1 },
      { id: "b.md", title: "Other", text: "# Other\n\nShip it, or revert it.\n", modified: 2 },
    ];
    const found = searchDocs(docs, "ship revert");
    expect(found.map((f) => [f.id, f.apart])).toEqual([["b.md", false], ["a.md", true]]);
    expect(found[1]!.lines).toEqual([{ line: 3, text: "We ship on Tuesdays.", heading: "Deploying" }]);
    expect(searchLibrary(docs, "ship rollback").terms).toEqual([{ term: "ship", docs: 2 }, { term: "rollback", docs: 0 }]);
    // Word for word alike: the newer first.
    expect(searchDocs([{ ...docs[1]!, id: "old.md", modified: 1 }, docs[1]!], "ship").map((f) => f.id)).toEqual(["b.md", "old.md"]);
  });

  it("offers the nearest when none has every word, and puts one that says it is old last", () => {
    const docs = [
      { id: "Archive/ship.md", title: "Ship", text: "# Ship\n\nShip on Friday.\n", modified: 9 },
      { id: "queue.md", title: "Queue", text: "# Queue\n\nJobs ship by message.\n\nSuperseded by [[Queue again]].\n", modified: 9 },
      { id: "now.md", title: "Now", text: "# Now\n\nWe ship daily.\n", modified: 1 },
    ];
    expect(searchLibrary(docs, "message broker ship").near).toEqual([
      { id: "queue.md", title: "Queue", has: ["message", "ship"] },
      { id: "Archive/ship.md", title: "Ship", has: ["ship"] },
      { id: "now.md", title: "Now", has: ["ship"] },
    ]);
    expect(searchDocs(docs, "ship").map((f) => [f.id, f.old])).toEqual([["now.md", false], ["Archive/ship.md", true], ["queue.md", true]]);
    // Only its title has the word: how it begins.
    expect(searchDocs([{ id: "n.md", title: "Now", text: "# Now\n\nWe ship daily.\n" }], "now")[0]!.start).toBe("We ship daily.");
  });

  it("a plural finds its singular; whole words find neither that nor a part of a word", () => {
    const docs = [{ id: "a.md", title: "A", text: "# A\n\nThe release has a RecvError.\n" }];
    for (const q of ["releases", "release", "cve", "releas"]) expect(searchDocs(docs, q), q).toHaveLength(1);
    for (const q of ["releases", "cve", "releas"]) expect(searchDocs(docs, q, { wholeWords: true }), q).toEqual([]);
    expect(searchDocs(docs, "release", { wholeWords: true })).toHaveLength(1);
  });

  it("a heading is given with those above it", () => {
    const text = "# Guide\n\n## Editor\n\n### Its job\n\nTyping.\n\n## Sync\n\n### Its job\n\nMerging.\n";
    expect(searchDocs([{ id: "g.md", title: "Guide", text }], "merging")[0]!.lines[0]!.heading).toBe("Sync > Its job");
  });

  it("counts by folder, one level at a time", () => {
    const ids = ["top.md", "A/1.md", "A/B/2.md", "C/3.md"];
    expect(byFolder(ids)).toEqual([{ folder: "A", count: 2 }, { folder: "C", count: 1 }]);
    expect(byFolder(ids, "A")).toEqual([{ folder: "A/B", count: 1 }]);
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
    copyBundle(bundle);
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
    expect(run("search", "private", "remote").out).toContain("  3: The remote is slow. Private thoughts.\n");
    expect(run("search", "remote", "--folder", "Work").out.split("\n")[0]).toMatch(/^Work\/sync-plan\.md\tSync plan\t2 lines\t\d{4}-\d\d-\d\d\t\d+ words$/);
    const none = run("search", "budget");
    expect([none.out, none.code]).toEqual(["", 0]);
    expect(none.err).toContain("Nothing in 3 documents");
    expect(run("search", "remote", "budget").err).toContain("On their own: remote in 2, budget in 0");
    // In pages, with where the rest are.
    const first = run("search", "remote", "--limit", "1");
    expect([first.out.match(/\.md\t/g)?.length, first.err.includes("1 to 1 of 2 documents. --page 2")]).toEqual([1, true]);
    expect(run("list", "--folder", "Work").out.split("\n").filter(Boolean)).toHaveLength(1);
    expect(run("list", "--sort", "title", "--limit", "1").out).toMatch(/^caching-notes/);
    expect(run("folders", "--depth", "1").out).toBe("Work\t1 document\n");
    // An option that isn't one is refused where it would mislead, else said.
    const wrong = run("list", "--fodler", "Work");
    expect([wrong.out, wrong.code]).toEqual(["", 1]);
    expect(wrong.err).toContain("doesn't take --fodler");
    const idle = run("refs", "diary", "--fodler=x");
    expect([idle.code, idle.err.includes("--fodler did nothing")]).toEqual([0, true]);
    // An id is found as it is; what isn't a document isn't, by any name.
    fs.mkdirSync(path.join(lib, ".trash"));
    fs.writeFileSync(path.join(lib, ".trash", "gone.md"), "# Gone\n");
    expect(run("read", "Work/sync-plan").out).toBe(DOCS[0]!.text);
    for (const id of [".trash/gone.md", "Work/../.trash/gone.md", ".trash/gone"]) expect(run("read", id).code, id).toBe(1);
    expect(run("list", "--help").out).toMatch(/^ {2}simplesaurus list/);
    const missing = run("read", "caching");
    expect(missing.code).not.toBe(0);
    expect(missing.err).toContain("Did you mean:\n  caching-notes.md\tCaching notes");
    expect(run("read", "quarterly").err).toContain("simplesaurus search");
  });
});

describe("the command's options", () => {
  it("are checked for the commands that only look", () => {
    expect(wrongFlags("list", ["folder", "limit"])).toBeNull();
    expect(wrongFlags("list", ["folder", "size"])).toContain("doesn't take --size");
    expect(wrongFlags("cite", ["size"])).toBeNull();
  });

  it("one command's help is its own lines", () => {
    const help = "DOCS\n  simplesaurus list [--a]  List\n      more about it\n  simplesaurus listing     Other\n\nMORE\n  simplesaurus list two\n";
    expect(helpFor(help, "list")).toBe("  simplesaurus list [--a]  List\n      more about it\n  simplesaurus list two\n");
    expect(helpFor(help, "nope")).toBe("");
  });

  it("a page is part of the list, and no limit is all of it", () => {
    expect(pageOf([1, 2, 3], 2, 2)).toEqual([3]);
    expect(pageOf([1, 2, 3], 0, 1)).toEqual([1, 2, 3]);
  });
});

it("links that lead nowhere are found, but not pictures, figures or code", () => {
  const md = "# A\n\n[[B]] [[B#Part]] [[#A]] ![[x.png]] [[plan.pdf]] [[fig:one]] [[C|see]] [[B#Gone]] `[[D]]`\n";
  const code = md.indexOf("`");
  const find = (n: string) => (n === "B" ? "# B\n\n## Part\n" : null);
  expect(brokenLinks(md, [[0, code]], find)).toEqual(["[[C|see]] links to no document in the library", "[[B#Gone]]: that document has no heading “Gone”"]);
});
