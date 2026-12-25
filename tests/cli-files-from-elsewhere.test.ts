// The `simplesaurus` command on files made by other programs (Notepad,
// PowerShell, Word) and on names other systems treat differently, run as
// agents run it.
import { beforeAll, describe, expect, it } from "vitest";
import { copyBundle } from "./cli-bundle";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { decodeText, likeFile, plainText, questionMarksForLetters } from "../cli/text-file";
import { freeName, namedForTitle, slugify } from "../cli/core";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  copyBundle(bundle);
});

function library(files: Record<string, string | Buffer>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  for (const [id, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
    fs.writeFileSync(path.join(lib, id), text);
  }
  const run = (input: string | Buffer, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  return { run, home, lib, read: (id: string) => fs.readFileSync(path.join(lib, id), "utf8") };
}

const utf16 = (s: string, big = false) => {
  const b = Buffer.from(`\ufeff${s}`, "utf16le");
  return big ? b.swap16() : b;
};

describe("text from other programs", () => {
  it("UTF-16 and a byte order mark are read as the text they hold", () => {
    expect(decodeText(utf16("Café ✓"))).toBe("Café ✓");
    expect(decodeText(utf16("Café ✓", true))).toBe("Café ✓");
    expect(decodeText(Buffer.from("\ufeffCafé"))).toBe("Café");
    expect(decodeText(Buffer.from("Café"))).toBe("Café");
  });

  it("--file and stdin take PowerShell's UTF-16", () => {
    const { run, read, home } = library({ "a.md": "# A\n" });
    const file = path.join(home, "u16.md");
    fs.writeFileSync(file, utf16("## Section\r\n\r\nBody ✓.\r\n"));
    expect(run("", "append", "a", "--file", file).code).toBe(0);
    expect(read("a.md")).toBe("# A\n\n## Section\n\nBody ✓.\n");
    expect(run("", "new", "--title", "B", "--file", file).out).toBe("b.md\n");
    expect(read("b.md")).toBe("# B\n\n## Section\n\nBody ✓.\n");
    expect(run(utf16("More."), "append", "a").code).toBe(0);
    expect(read("a.md")).toBe("# A\n\n## Section\n\nBody ✓.\n\nMore.\n");
  });

  it("letters lost to question marks are noticed, questions and addresses aren't", () => {
    expect(questionMarksForLetters("Caf? ??? ?")).toBe(true);
    expect(questionMarksForLetters("na?ve")).toBe(true);
    expect(questionMarksForLetters("Is it? Yes. See https://a.example/b?c=d")).toBe(false);
    expect(questionMarksForLetters("Café ???")).toBe(false);
  });
});

describe("a document saved by Notepad", () => {
  const NOTEPAD = "\ufeff# Case Test\r\n\r\nText.\r\n\r\n## Second\r\n\r\nMore.\r\n";

  it("its title is in the outline, and an edit changes only what it edits", () => {
    const { run, read } = library({ "case-test.md": NOTEPAD });
    expect(run("", "outline", "case-test").out).toContain("# Case Test");
    expect(run("", "replace", "case-test", "--old", "More.", "--new", "Edited.").code).toBe(0);
    expect(read("case-test.md")).toBe(NOTEPAD.replace("More.", "Edited."));
  });

  it("text over several lines is found in it", () => {
    const { run, read } = library({ "case-test.md": NOTEPAD });
    expect(run("Under the title.\n", "section", "case-test", "Case Test", "--append").code).toBe(0);
    expect(read("case-test.md").startsWith("\ufeff# Case Test\r\n")).toBe(true);
    expect(read("case-test.md").replaceAll("\r\n", "")).not.toContain("\n");
  });

  it("the form is the file's own, and a new file's is plain", () => {
    expect(plainText(NOTEPAD).startsWith("# Case Test\n")).toBe(true);
    expect(likeFile("a\nb\n", "x\r\ny\r\n")).toBe("a\r\nb\r\n");
    expect(likeFile("a\nb\n", "\ufeffx\ny\n")).toBe("\ufeffa\nb\n");
    expect(likeFile("a\nb\n", "")).toBe("a\nb\n");
    expect(likeFile("a\n", "a\nb\nc\r\n")).toBe("a\n");
  });
});

describe("names on every system", () => {
  it("a title Windows keeps for a device gets a name every system can hold", () => {
    for (const t of ["CON", "nul", "Aux", "PRN", "com1", "LPT9"]) {
      expect(slugify(t)).toBe(`${t.toLowerCase()}-1`);
      expect(namedForTitle(`${t.toLowerCase()}-1.md`, t)).toBe(true);
      // One made before this rule is renamed at its next save.
      expect(namedForTitle(`${t.toLowerCase()}.md`, t)).toBe(true);
    }
    for (const t of ["console", "com10", "con artist"]) expect(slugify(t)).toBe(t.replace(" ", "-"));
  });

  it("a name that differs only in its case is taken: on Windows and macOS it is the same file", () => {
    expect(freeName(new Set(["Case.md"]), "case")).toBe("case-2.md");
    expect(freeName(new Set(["Case.md"]), "case", "Case.md")).toBe("case.md");
    const { run, read } = library({ "Case.md": "# Something\n" });
    expect(run("", "new", "--title", "Case").out).toBe("case-2.md\n");
    expect(read("Case.md")).toBe("# Something\n");
  });

  it("a document is found through a link to the library, as by its id", () => {
    const { run, home, lib } = library({ "Notes/a.md": "# A\n\nText.\n" });
    fs.symlinkSync(lib, path.join(home, "link"), "junction");
    expect(run("", "outline", path.join(home, "link", "Notes", "a.md")).out).toContain("# A");
  });

  it("a folder made again is said to be there", () => {
    const { run } = library({ "Notes/a.md": "# A\n" });
    expect(run("", "folder", "new", "Notes")).toMatchObject({ out: "Notes\n", code: 0, err: expect.stringContaining("already") });
    // (A document of that name isn't the folder.)
    expect(run("", "new", "--title", "Plans").out).toBe("plans.md\n");
    expect(run("", "folder", "new", "plans")).toMatchObject({ out: "plans\n", err: "" });
  });
});

describe("options", () => {
  it("suggest --delete takes its text, and section --delete still takes none", () => {
    const { run, read } = library({ "a.md": "# A\n\nKeep this Detail here.\n\n## Old\n\nGone.\n" });
    expect(run("", "suggest", "a", "--delete", "Detail").code).toBe(0);
    expect(run("", "review", "a").out).toContain("Detail");
    expect(run("", "section", "--delete", "a", "Old").code).toBe(0);
    expect(read("a.md")).not.toContain("Gone.");
  });

  it("an option that takes no value leaves the word after it alone", () => {
    const { run } = library({ "a.md": "# A\n\nText.\n" });
    expect(run("", "export", "--ascii", "a")).toMatchObject({ out: "# A\n\nText.\n", code: 0 });
  });

  it("decide takes an option's title", () => {
    const { run } = library({ "a.md": "# A\n" });
    const add = run("Which?\n\n### Option: Blue\n\nCalm.\n\n### Option: Red\n\nLoud.\n", "decision", "add", "a", "--question", "Colour?");
    expect(add.code).toBe(0);
    expect(run("", "decide", "a", add.out.trim(), "red").code).toBe(0);
    expect(run("", "decisions", "a").out).toMatch(/Red/);
    expect(run("", "decide", "a", add.out.trim(), "Green").err).toContain("no option");
  });

  it("the last section leaves out the AI use line", () => {
    const { run, read } = library({ "a.md": "# A\n\n## Results\n\nOne.\n\n*AI use:* Claude (Anthropic) drafted text in this document.\n" });
    expect(run("", "section", "a", "Results").out).toBe("## Results\n\nOne.\n");
    expect(run("Two.\n", "section", "a", "Results", "--append").code).toBe(0);
    expect(read("a.md")).toMatch(/One\.\n\nTwo\.\n\n\*AI use:\*/);
  });

  it("an export that can't be written says why in words", () => {
    const { run, home } = library({ "a.md": "# A\n\nText.\n" });
    const r = run("", "export", "a", "--format", "docx", "--out", path.join(home, "none", "a.docx"));
    expect(r.code).toBe(1);
    expect(r.err).toContain("there is no folder");
    expect(r.err).not.toContain("ENOENT");
  });
});
