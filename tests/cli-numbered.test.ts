// Numbered tables, equations, theorems and headings from the command line,
// run as agents run it, against a library in a temporary folder.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
});

function library(files: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  fs.mkdirSync(lib, { recursive: true });
  for (const [id, text] of Object.entries(files)) fs.writeFileSync(path.join(lib, id), text);
  const run = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  return { run, read: (id: string) => fs.readFileSync(path.join(lib, id), "utf8") };
}

const DOC = `# Paper

## Method

Some text.

*Table 5.* Latency by cache size.

| Size | p50 |
| --- | --- |
| 1 | 2 |

$$
E = mc^2 \\tag{3}
$$

**Theorem 2 (Pythagoras).** In a right triangle the squares add up.

## Results

Nothing yet.
`;

describe("simplesaurus refs, headings and contents", () => {
  it("an agent writes labels and placeholders; the save numbers and ties them", () => {
    const { run, read } = library({ "paper.md": DOC });
    const refs = run("", "refs", "paper").out;
    expect(refs).toContain("Table 1\t[[tbl:tbl-latency-cache-size]]\tLatency by cache size.");
    expect(refs).toContain("Equation 1\t[[eq:eq-equation]]");
    expect(refs).toContain("Theorem 1\t[[thm:thm-pythagoras]]\tPythagoras");
    expect(refs).toContain("Method\t[[sec:Method]]\t##");
    const r = run("By [[thm:thm-pythagoras]], [[tbl:tbl-latency-cache-size]], [[eq:eq-equation]] and [[sec:Method]].\n", "section", "paper", "Results", "--write");
    expect(r.code).toBe(0);
    const md = read("paper.md");
    expect(md).toContain("By [Theorem 1](#thm-pythagoras), [Table 1](#tbl-latency-cache-size), [Equation 1](#eq-equation) and [Method](#method).");
    expect(md).toContain("*Table 1.* Latency");
    expect(md).toContain("\\tag{1}");
    expect(md).toMatch(/<!-- simplesaurus:theorem thm-pythagoras [0-9a-f]{8} -->\n$/);
    expect(run("", "check", "paper").out).toContain("OK");
  });

  it("headings are numbered and unnumbered, with references following", () => {
    const { run, read } = library({ "paper.md": DOC.replace("Nothing yet.", "See [[sec:Method]].") });
    expect(run("", "headings", "paper").out.trim()).toBe("plain");
    expect(run("", "headings", "paper", "number").code).toBe(0);
    let md = read("paper.md");
    expect(md).toContain("## 1 Method");
    expect(md).toContain("## 2 Results\n\nSee [Section 1](#1-method).");
    expect(md).toContain("# Paper\n");
    expect(run("", "headings", "paper").out.trim()).toBe("numbered");
    expect(run("", "refs", "paper").out).toContain("Section 1\t[[sec:Method]]");
    run("", "headings", "paper", "plain");
    md = read("paper.md");
    expect(md).toContain("## Method");
    expect(md).toContain("See [Method](#method).");
  });

  it("a contents list is added, kept in step, and removed", () => {
    const { run, read } = library({ "paper.md": DOC });
    expect(run("", "contents", "paper").code).toBe(0);
    expect(read("paper.md")).toContain("## Contents\n\n- [Method](#method)\n- [Results](#results)\n\n## Method");
    expect(read("paper.md")).not.toContain("simplesaurus:contents");
    run("", "headings", "paper", "number");
    expect(read("paper.md")).toContain("## Contents\n\n- [1 Method](#1-method)\n- [2 Results](#2-results)\n\n## 1 Method");
    run("## 3 Discussion\n\nMore.\n", "append", "paper");
    expect(read("paper.md")).toContain("- [3 Discussion](#3-discussion)");
    const exported = run("", "export", "paper").out;
    expect(exported).toContain("- [1 Method](#1-method)");
    expect(exported).not.toContain("simplesaurus:");
    // Only a depth that isn't three levels is written into the file.
    run("", "contents", "paper", "--depth", "1");
    expect(read("paper.md")).toContain("## Contents\n\n<!-- simplesaurus:contents 1 -->\n\n- [1 Method](#1-method)");
    run("", "contents", "paper");
    expect(read("paper.md")).not.toContain("simplesaurus:contents");
    run("", "contents", "paper", "--remove");
    expect(read("paper.md")).not.toContain("simplesaurus:contents");
    expect(read("paper.md")).not.toContain("- [1 Method]");
  });

  it("a reference to something that isn't there is reported by check", () => {
    const { run } = library({ "paper.md": DOC + "\nSee [[tbl:nothing]] and [Equation 4](#eq-gone).\n" });
    run("", "headings", "paper", "plain");
    const out = run("", "check", "paper").out;
    expect(out).toContain("tbl-nothing");
    expect(out).toContain("eq-gone");
  });

  it("the Pandoc export numbers nothing itself", () => {
    const { run } = library({ "paper.md": DOC + "\nSee [[tbl:tbl-latency-cache-size]].\n" });
    run("", "headings", "paper", "plain");
    const out = run("", "export", "paper", "--for", "pandoc").out;
    expect(out).toContain(": Latency by cache size. {#tbl-latency-cache-size}");
    expect(out).toContain("See @tbl-latency-cache-size.");
  });

  it("links from other documents follow a heading whose number changes", () => {
    const { run, read } = library({
      "paper.md": DOC,
      "notes.md": "# Notes\n\nSee [the method](paper.md#method), [results](<paper.md#results>), [top](paper.md) and [elsewhere](other.md#method). In code: `[x](paper.md#method)`.\n",
      "other.md": "# Other\n\n## Method\n",
    });
    const r = run("", "headings", "paper", "number");
    expect(r.err).toContain("Updated links to headings in 1 document: notes.md");
    expect(read("notes.md")).toContain("See [the method](paper.md#1-method), [results](<paper.md#2-results>), [top](paper.md) and [elsewhere](other.md#method). In code: `[x](paper.md#method)`.");
    run("## Background\n\nText.\n", "section", "paper", "Background", "--create", "--after", "Method");
    run("", "headings", "paper", "plain");
    expect(read("notes.md")).toContain("[the method](paper.md#method), [results](<paper.md#results>)");
  });
});
