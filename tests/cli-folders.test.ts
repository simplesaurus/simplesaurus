// The `simplesaurus` command's folders and moves, run as agents run it,
// against a library in a temporary folder: making and renaming folders, and
// links between documents kept working when a document's path changes.
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  copyBundle(bundle);
});

function library(files: Record<string, string> = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  for (const [id, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
    fs.writeFileSync(path.join(lib, id), text);
  }
  const run = (...args: string[]) => runWith("", ...args);
  const runWith = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const read = (id: string) => fs.readFileSync(path.join(lib, id), "utf8");
  return { lib, run, runWith, read };
}

describe("folders from the command line", () => {
  it("makes a folder, with its parents, and lists it", () => {
    const { run, lib } = library();
    expect(run("folder", "new", "Clients/Acme/")).toMatchObject({ out: "Clients/Acme\n", code: 0 });
    expect(fs.statSync(path.join(lib, "Clients/Acme")).isDirectory()).toBe(true);
    expect(run("folders").out).toBe("Clients\nClients/Acme\n");
  });

  it("refuses names the app refuses", () => {
    const { run } = library();
    for (const bad of ["", ".hidden", "Templates", "a/../b", "a:b"]) expect(run("folder", "new", bad).code).toBe(1);
  });

  it("moves a folder into another and back out, keeping links to the documents inside working", () => {
    const { run, read, lib } = library({
      "Work/plan.md": "# Plan\n",
      "Work/drafts/idea.md": "# Idea\n",
      "Archive/note.md": "# Note\n",
      "index.md": "# Index\n\n[The plan](Work/plan.md)\n",
    });
    // Never into itself, a folder inside it, or one that isn't there.
    expect(run("folder", "move", "Work", "--to", "Work").code).toBe(1);
    expect(run("folder", "move", "Work", "--to", "Work/drafts").code).toBe(1);
    expect(run("folder", "move", "Work", "--to", "Nowhere").code).toBe(1);
    expect(run("folder", "move", "Work").code).toBe(1);
    expect(fs.existsSync(path.join(lib, "Work/plan.md"))).toBe(true);
    expect(run("folder", "move", "Work", "--to", "Archive")).toMatchObject({ out: "Archive/Work\n", code: 0 });
    expect(fs.existsSync(path.join(lib, "Archive/Work/drafts/idea.md"))).toBe(true);
    expect(fs.existsSync(path.join(lib, "Work"))).toBe(false);
    expect(read("index.md")).toContain("(Archive/Work/plan.md)");
    expect(run("folder", "move", "Archive/Work", "--to", "")).toMatchObject({ out: "Work\n", code: 0 });
    expect(read("index.md")).toContain("(Work/plan.md)");
  });

  it("renames a folder, keeping links to the documents inside working", () => {
    const { run, read, lib } = library({
      "Clients/acme.md": "# Acme\n\n[Index](../index.md) [[beta]]\n",
      "Clients/old/beta.md": "# Beta\n",
      "index.md": "# Index\n\n[[Clients/acme]] and [A](Clients/acme.md) and [[beta]] and `[[Clients/acme]]`\n",
    });
    const r = run("folder", "rename", "Clients", "Customers");
    expect(r).toMatchObject({ out: "Customers\n", code: 0 });
    expect(r.err).toContain("index.md");
    expect(fs.existsSync(path.join(lib, "Clients"))).toBe(false);
    expect(read("index.md")).toBe("# Index\n\n[[Customers/acme]] and [A](Customers/acme.md) and [[beta]] and `[[Clients/acme]]`\n");
    expect(read("Customers/acme.md")).toBe("# Acme\n\n[Index](../index.md) [[beta]]\n");
    // Only the last part is renamed, as in the app.
    expect(run("folder", "rename", "Customers/old", "Older").out).toBe("Customers/Older\n");
  });

  it("won't rename onto another folder, Templates, or the organisation's folder", () => {
    const { run, lib } = library({ "a/x.md": "# X\n", "b/y.md": "# Y\n", "Acme/z.md": "# Z\n", ".simplesaurus/org": "Acme" });
    expect(run("folder", "rename", "a", "b").code).toBe(1);
    expect(run("folder", "rename", "a", "Templates").code).toBe(1);
    expect(run("folder", "rename", "nothing", "c").code).toBe(1);
    const org = run("folder", "rename", "Acme", "Other");
    expect(org.code).toBe(1);
    expect(org.err).toContain("organisation");
    expect(fs.existsSync(path.join(lib, "Acme/z.md"))).toBe(true);
  });
});

describe("links follow a document from the command line", () => {
  it("a move rewrites links to it and its own relative links, and says where", () => {
    const { run, read } = library({
      "plan.md": "# Plan\n\n[Notes](notes.md)\n",
      "notes.md": "# Notes\n\n[[plan]] [the plan](plan.md#goals) [[fig:plan]]\n",
    });
    const r = run("move", "plan", "--to", "Work");
    expect(r.out).toBe("Work/plan.md\n");
    expect(r.err).toMatch(/notes\.md/);
    expect(read("notes.md")).toBe("# Notes\n\n[[plan]] [the plan](Work/plan.md#goals) [[fig:plan]]\n");
    expect(read("Work/plan.md")).toBe("# Plan\n\n[Notes](../notes.md)\n");
  });

  it("reports the numbered destination and updates links to that name", () => {
    const { run, read } = library({ "plan.md": "# Moving plan\n", "Work/plan.md": "# Other plan\n", "index.md": "[Plan](plan.md)\n" });
    expect(run("move", "plan.md", "--to", "Work")).toMatchObject({ code: 0, out: "Work/plan-2.md\n" });
    expect(read("Work/plan.md")).toBe("# Other plan\n");
    expect(read("Work/plan-2.md")).toBe("# Moving plan\n");
    expect(read("index.md")).toBe("[Plan](Work/plan-2.md)\n");
  });

  it("a new title that renames the file renames links to it", () => {
    const { runWith, read } = library({ "plan.md": "# Plan\n", "notes.md": "# Notes\n\n[[plan|the plan]] ![[plan#Goals]] [p](plan.md)\n" });
    const r = runWith("# Project plan\n\nGoals.\n", "write", "plan");
    expect(r.out).toBe("project-plan.md\n");
    expect(r.err).toMatch(/notes\.md/);
    expect(read("notes.md")).toBe("# Notes\n\n[[project-plan|the plan]] ![[project-plan#Goals]] [p](project-plan.md)\n");
  });
});

describe("editing a document that Simplesaurus has open", () => {
  it("adds to a section as the file is when the text to add has all arrived, not as it was when the command started", async () => {
    const { lib, read } = library({ "plan.md": "# Plan\n\n## Risks\n\nOne.\n" });
    const home = path.dirname(lib);
    const child = spawn(process.execPath, [bundle, "section", "plan.md", "Risks", "--append"], { env: homeFor(home).env });
    const done = new Promise<number | null>((r) => child.on("close", r));
    // The command has started and is waiting for its text (a pipeline
    // upstream of it still running); the person types and the app saves.
    await new Promise((r) => setTimeout(r, 400));
    fs.writeFileSync(path.join(lib, "plan.md"), "# Plan\n\n## Risks\n\nOne.\n\nTyped meanwhile.\n");
    child.stdin.end("From the agent.\n");
    expect(await done).toBe(0);
    expect(read("plan.md")).toContain("Typed meanwhile.");
    expect(read("plan.md")).toContain("From the agent.");
  });

  it("a link written with a document's title follows a new title, by file name", () => {
    const { run, read } = library({ "the-plan.md": "# The plan\n\nWords.\n", "notes.md": "# Notes\n\n[[The plan]] and [[the-plan]].\n" });
    const r = run("replace", "the-plan", "--old", "# The plan", "--new", "# The project plan");
    expect(r.code, r.err).toBe(0);
    expect(read("notes.md")).toBe("# Notes\n\n[[the-project-plan|The plan]] and [[the-project-plan]].\n");
    expect(r.err).toContain("Updated links in 1 document");
  });
});
