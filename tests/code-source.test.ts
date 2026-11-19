import { describe, expect, it, beforeAll } from "vitest";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { codeEntry, codeRef, crateOf, numbered, parseRef, permalink, webOf } from "../cli/code-source";
import { addSourceFrom, checkQuote, receiptParts, renderPage } from "../cli/sources";

describe("remotes and permalinks", () => {
  it("turns every remote style into a web address", () => {
    expect(webOf("ssh://git@git.datamasque.com/datamasque/datamasque.git")).toBe("https://git.datamasque.com/datamasque/datamasque");
    expect(webOf("git@github.com:owner/repo.git")).toBe("https://github.com/owner/repo");
    expect(webOf("https://user:token@gitlab.com/group/sub/repo.git")).toBe("https://gitlab.com/group/sub/repo");
    expect(webOf("/srv/git/local.git")).toBeNull();
  });

  const ref = (web: string, from = 10, to = 20, dirty = false) =>
    ({ root: "/r", file: "agent/run.py", commit: "a1b2c3d4e5f6", from, to, dirty, web, owner: "o", year: "2026" });
  it("uses each host's own format, pinned to the commit", () => {
    expect(permalink(ref("https://git.datamasque.com/dm/dm"))).toBe("https://git.datamasque.com/dm/dm/-/blob/a1b2c3d4e5f6/agent/run.py#L10-20");
    expect(permalink(ref("https://github.com/o/r"))).toBe("https://github.com/o/r/blob/a1b2c3d4e5f6/agent/run.py#L10-L20");
    expect(permalink(ref("https://github.com/o/r", 7, 7))).toBe("https://github.com/o/r/blob/a1b2c3d4e5f6/agent/run.py#L7");
  });
  it("never links to a commit that doesn't contain the cited text", () => {
    expect(permalink(ref("https://github.com/o/r", 1, 2, true))).toBeNull();
  });
});

describe("references", () => {
  it("parses ranges written in any of the usual ways", () => {
    const f = path.join(os.tmpdir(), `pl-ref-${process.pid}.py`);
    fs.writeFileSync(f, "x\n");
    expect(parseRef(`${f}:3-9`)).toEqual({ file: f, from: 3, to: 9 });
    expect(parseRef(`${f}#L3-L9`)).toEqual({ file: f, from: 3, to: 9 });
    expect(parseRef(`${f}#L4`)).toEqual({ file: f, from: 4, to: 4 });
    expect(parseRef(f, "5-6")).toEqual({ file: f, from: 5, to: 6 });
    expect(parseRef(f)).toEqual({ file: f, from: undefined, to: undefined });
    fs.rmSync(f);
  });
});

describe("a file in a git repository", () => {
  let repo: string;
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8" }).trim();
  beforeAll(() => {
    repo = fs.mkdtempSync(path.join(os.tmpdir(), "pl-repo-"));
    git("init", "-q");
    git("config", "user.email", "t@example.com");
    git("config", "user.name", "T");
    git("remote", "add", "origin", "ssh://git@git.example.com/acme/masker.git");
    fs.mkdirSync(path.join(repo, "src"));
    fs.writeFileSync(path.join(repo, "src/mask.py"), ["def mask(row):", "    # Replace every email with a fake one", "    return fake_email(row)", "", "def other():", "    pass", ""].join("\n"));
    git("add", ".");
    git("commit", "-qm", "init");
  });

  it("pins lines to the commit and links to them", () => {
    const { ref, text } = codeRef(path.join(repo, "src/mask.py"), 1, 3);
    expect(text).toBe("def mask(row):\n    # Replace every email with a fake one\n    return fake_email(row)");
    expect(ref).toMatchObject({ file: "src/mask.py", from: 1, to: 3, dirty: false, web: "https://git.example.com/acme/masker", owner: "acme" });
    expect(ref.commit).toBe(git("rev-parse", "HEAD"));
    const entry = codeEntry(ref);
    expect(entry).toMatch(/^acme \(\d{4}\)\. \*src\/mask\.py\*, lines 1–3 \[Source code\]\. git\.example\.com\/acme\/masker, commit `[0-9a-f]{10}`\. <https:\/\/git\.example\.com\/acme\/masker\/-\/blob\/[0-9a-f]{40}\/src\/mask\.py#L1-3>$/);
    expect(codeEntry(ref, "Acme Ltd")).toMatch(/^Acme Ltd \(/);
  });

  it("says when the file has uncommitted changes, and drops the link", () => {
    fs.appendFileSync(path.join(repo, "src/mask.py"), "# new\n");
    const { ref } = codeRef(path.join(repo, "src/mask.py"), 1, 2);
    expect(ref.dirty).toBe(true);
    expect(codeEntry(ref)).toMatch(/\[Source code, with uncommitted changes\]\. git\.example\.com\/acme\/masker, commit `[0-9a-f]{10}`\.$/);
    git("checkout", "--", ".");
  });

  it("receipt parts sit between lines of code, not all at the end", () => {
    const { ref, text } = codeRef(path.join(repo, "src/mask.py"), 1, 6);
    const s = addSourceFrom("u", "t", numbered(text, 1), { authors: [], url: "u" });
    s.code = { ...ref, entry: "" };
    const lines = renderPage(s, 0).split("\n");
    const first = lines.findIndex((l) => l.startsWith("⟦receipt"));
    const lastCode = lines.map((l, i) => (/^\s*\d+│/.test(l) ? i : -1)).filter((i) => i >= 0).pop()!;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(lastCode);
    expect(lines.filter((l) => l.startsWith("⟦receipt"))).toHaveLength(receiptParts(s).length);
  });

  it("quotes from code may include the line numbers or not", () => {
    const { ref, text } = codeRef(path.join(repo, "src/mask.py"), 1, 3);
    const s = addSourceFrom("u", "t", numbered(text, 1), { authors: [], url: "u" });
    s.code = { ...ref, entry: "" };
    expect(checkQuote(s, "# Replace every email with a fake one")).toBeNull();
    expect(checkQuote(s, "2│     # Replace every email with a fake one\n3│     return fake_email(row)")).toBeNull();
    expect(checkQuote(s, "    # Replace every email with a fake one\n    return fake_email(row)")).toBeNull();
    expect(checkQuote(s, "return x")).toMatch(/too short/);
    expect(checkQuote(s, "return real_email(row) unchanged")).toMatch(/isn't in/);
  });
});

describe("sources outside git", () => {
  it("recognises a crate in Cargo's registry", () => {
    expect(crateOf("/home/u/.cargo/registry/src/index.crates.io-1949cf8c6b5b557f/regex-1.13.1/src/lib.rs")).toEqual({ name: "regex", version: "1.13.1", path: "src/lib.rs" });
    expect(crateOf("/home/u/.cargo/registry/src/index.crates.io-x/fancy-regex-0.14.0-beta.1/src/a.rs")).toEqual({ name: "fancy-regex", version: "0.14.0-beta.1", path: "src/a.rs" });
    expect(crateOf("/home/u/bench/out.txt")).toBeNull();
  });
});
