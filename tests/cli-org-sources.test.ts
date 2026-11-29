// Citing a document in the organisation's shared folder from the command
// line, as agents do: the source is the document at one commit of the
// folder's history, read and cited like any other source, and its entry
// links to the document by a relative link that moves keep working.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
});

const PLAN = [
  "---",
  "tags: [launch]",
  "---",
  "# Launch plan",
  "",
  "We launch the new service in March, after two weeks of testing with the support team and a review of the costs.",
  "",
  "<!--note: check the date with Sam-->",
  "",
  "The budget for the first year is held by the operations group, which reports to the board every quarter.",
  "",
  "<!-- simplesaurus:layout a4 -->",
  "",
].join("\n");

/** A library with an organisation folder "Acme" and its history, as the app keeps it. */
function library(files: Record<string, string> = {}, config: Record<string, unknown> = {}) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(path.join(home, "config", "simplesaurus"), { recursive: true });
  fs.writeFileSync(path.join(home, "config", "simplesaurus", "config.json"), JSON.stringify({ library: lib, shareName: "Grace Hopper", ...config }));
  for (const [id, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
    fs.writeFileSync(path.join(lib, id), text);
  }
  fs.mkdirSync(path.join(lib, ".simplesaurus"), { recursive: true });
  fs.mkdirSync(path.join(lib, "Acme"), { recursive: true });
  fs.writeFileSync(path.join(lib, ".simplesaurus", "org"), "Acme");
  const gitEnv = { ...process.env, GIT_AUTHOR_NAME: "Ada Lovelace", GIT_AUTHOR_EMAIL: "simplesaurus@localhost", GIT_COMMITTER_NAME: "Ada Lovelace", GIT_COMMITTER_EMAIL: "simplesaurus@localhost", GIT_AUTHOR_DATE: "2025-06-01T12:00:00Z", GIT_COMMITTER_DATE: "2025-06-01T12:00:00Z" };
  const git = (...args: string[]) =>
    execFileSync("git", ["--git-dir", path.join(lib, ".simplesaurus", "org.git"), "--work-tree", path.join(lib, "Acme"), ...args], { encoding: "utf8", env: gitEnv }).trim();
  git("init", "-q", "-b", "main");
  if (fs.readdirSync(path.join(lib, "Acme")).length) {
    git("add", "-A");
    git("-c", "commit.gpgsign=false", "commit", "-q", "-m", "Started the history");
  }
  const runWith = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, "config"), XDG_CACHE_HOME: path.join(home, "cache") }, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const run = (...args: string[]) => runWith("", ...args);
  const read = (id: string) => fs.readFileSync(path.join(lib, id), "utf8");
  return { home, lib, run, read, git };
}

/** Every page of a source, and its receipt. */
function readAll(run: (...a: string[]) => { out: string }, id: string): { text: string; receipt: string } {
  let text = "";
  for (let page = 1; ; page++) {
    const out = run("source", "read", id, "--page", String(page)).out;
    text += out;
    if (!out.includes("Read the next one")) break;
  }
  return { text, receipt: [...text.matchAll(/⟦receipt part \d+ of \d+: ([0-9a-f]{4})⟧/g)].map((m) => m[1]).join("-") };
}

describe("citing an organisation document", () => {
  it("adds the committed version, reads it, and cites it with a quote and receipt", () => {
    const { run, read, git } = library({ "Acme/plan.md": PLAN, "Reports/q4-report.md": "# Q4 report\n\nWe launch in March.\n" });
    const commit = git("rev-parse", "HEAD");
    const add = run("source", "add", "Acme/plan.md");
    expect(add.code, add.err).toBe(0);
    const id = add.out.split("\t")[0];
    expect(id).toMatch(/^plan-[0-9a-f]{7}$/);
    expect(id.endsWith(commit.slice(0, 7))).toBe(true);
    // Nothing new to commit: the version is the one already in the history.
    expect(git("rev-parse", "HEAD")).toBe(commit);

    const { text, receipt } = readAll(run, id);
    expect(text).toContain("We launch the new service in March");
    // No front matter, notes or hidden blocks in the source's text.
    expect(text).not.toContain("tags:");
    expect(text).not.toContain("check the date with Sam");
    expect(text).not.toContain("simplesaurus:");

    const cite = run("cite", id, "--into", "Reports/q4-report.md", "--after", "We launch in March", "--quote", "We launch the new service in March, after two weeks", "--receipt", receipt);
    expect(cite.code, cite.err).toBe(0);
    expect(read("Reports/q4-report.md")).toBe(
      `# Q4 report\n\nWe launch in March[^plan].\n\n[^plan]: Lovelace, A. (2025). *Launch plan* [Organisation document]. [Acme/plan.md](../Acme/plan.md) (version ${commit.slice(0, 7)})\n`,
    );
    // A quote that isn't in that version is refused.
    expect(run("cite", id, "--into", "Reports/q4-report.md", "--after", "We launch", "--quote", "We launch the new service in April with no testing").code).toBe(1);
  });

  it("commits changes not yet in the folder's history first, and pins that commit", () => {
    const { run, git, lib } = library({ "Acme/plan.md": PLAN });
    const before = git("rev-parse", "HEAD");
    fs.writeFileSync(path.join(lib, "Acme/plan.md"), PLAN.replace("in March", "in April"));
    fs.writeFileSync(path.join(lib, "Acme/other.md"), "# Other\n\nNot cited, so not committed by citing.\n");
    const add = run("source", "add", path.join(lib, "Acme/plan.md"));
    expect(add.code, add.err).toBe(0);
    const head = git("rev-parse", "HEAD");
    expect(head).not.toBe(before);
    expect(add.out.split("\t")[0]).toBe(`plan-${head.slice(0, 7)}`);
    expect(git("log", "-1", "--format=%an|%s")).toBe("Grace Hopper|Edited Launch plan");
    // Only the cited document went into that commit.
    expect(git("show", "--name-only", "--format=", "HEAD")).toBe("plan.md");
    expect(readAll(run, add.out.split("\t")[0]).text).toContain("in April");
  });

  it("follows the bibliography link when the cited document moves", () => {
    const { run, read, git } = library({ "Acme/plan.md": PLAN, "Reports/q4-report.md": "# Q4 report\n\nWe launch in March.\n" });
    const id = run("source", "add", "Launch plan").out.split("\t")[0];
    const { receipt } = readAll(run, id);
    expect(run("cite", id, "--into", "Reports/q4-report.md", "--after", "We launch in March", "--quote", "We launch the new service in March, after two weeks", "--receipt", receipt).code).toBe(0);
    expect(run("folder", "new", "Acme/2026").code).toBe(0);
    expect(run("move", "Acme/plan.md", "--to", "Acme/2026").code).toBe(0);
    expect(read("Reports/q4-report.md")).toContain(`[Acme/plan.md](../Acme/2026/plan.md) (version ${git("rev-parse", "HEAD").slice(0, 7)})`);
  });

  it("refuses a document in the person's own library, saying why", () => {
    const { run } = library({ "Acme/plan.md": PLAN, "Private/diary.md": "# Diary\n\nSomething long enough to be a source, with words in it.\n" });
    for (const ref of ["Private/diary.md", "Diary"]) {
      const r = run("source", "add", ref);
      expect(r.code).toBe(1);
      expect(r.err).toContain("your own library");
      expect(r.err).toContain("couldn't open it");
    }
  });

  it("refuses to archive an organisation document", () => {
    const { run } = library({ "Acme/plan.md": PLAN, "Reports/q4-report.md": "# Q4 report\n" });
    const id = run("source", "add", "Acme/plan.md").out.split("\t")[0];
    for (const ref of [id, "Acme/plan.md", "../Acme/plan.md"]) {
      const r = run("archive", ref, "--into", "Reports/q4-report.md");
      expect(r.code).toBe(1);
      expect(r.err).toContain("not archived");
      expect(r.err).toContain("organisation");
    }
  });
});
