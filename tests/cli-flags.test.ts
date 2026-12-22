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
});
