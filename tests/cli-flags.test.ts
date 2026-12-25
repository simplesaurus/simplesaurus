// How the `simplesaurus` command reads its flags, run as agents run it.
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

describe("flags", () => {
  it("every option only ever asked for with has() is known to take no value", () => {
    const code = fs.readFileSync(path.join(__dirname, "../cli/simplesaurus.ts"), "utf8");
    const names = (re: RegExp) => new Set([...code.matchAll(re)].map((m) => m[1]!));
    const valued = names(/\bflag\("([\w-]+)"\)/g);
    const known = new Set([.../const NO_VALUE = new Set\(\[(.*?)\]\)/s.exec(code)![1]!.matchAll(/"([\w-]+)"/g)].map((m) => m[1]!));
    const asked = [...names(/\b(?:has|flags\.has)\("([\w-]+)"\)/g)].filter((n) => !valued.has(n));
    expect(asked.filter((n) => !known.has(n))).toEqual([]);
    expect([...known].filter((n) => valued.has(n))).toEqual([]);
  });

  it("--key=value keeps every “=” in the value", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
    const lib = path.join(home, "lib");
    fs.mkdirSync(homeFor(home).config, { recursive: true });
    fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
    fs.mkdirSync(lib);
    fs.writeFileSync(path.join(lib, "code.md"), "# Code\n\nWe set `a = b` here.\n");
    const r = spawnSync(process.execPath, [bundle, "replace", "code.md", "--old=`a = b`", "--new=`a == b`"], { env: homeFor(home).env, encoding: "utf8" });
    expect(r.status).toBe(0);
    expect(fs.readFileSync(path.join(lib, "code.md"), "utf8")).toContain("We set `a == b` here.");
  });

  it("search looks in the folders given, as many as there are, and says when one isn't there", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
    const lib = path.join(home, "lib");
    fs.mkdirSync(homeFor(home).config, { recursive: true });
    fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
    for (const id of ["top.md", "Work/plan.md", "Work/Old/plan.md", "Home/roof.md"]) {
      fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
      fs.writeFileSync(path.join(lib, id), "# A page\n\nMend the roof.\n");
    }
    const run = (...args: string[]) => spawnSync(process.execPath, [bundle, "search", "roof", "--json", ...args], { env: homeFor(home).env, encoding: "utf8" });
    const ids = (...args: string[]) => (JSON.parse(run(...args).stdout) as { id: string }[]).map((f) => f.id).sort();
    expect(ids("--folder", "Work", "--folder", "Home/", "--not-folder", "Work/Old")).toEqual(["Home/roof.md", "Work/plan.md"]);
    expect(ids("--not-folder=Work")).toEqual(["Home/roof.md", "top.md"]);
    const wrong = run("--folder", "Wrok");
    expect(wrong.status).not.toBe(0);
    expect(wrong.stderr).toContain("no folder “Wrok”");
  });
});
