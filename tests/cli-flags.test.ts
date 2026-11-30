// How the `simplesaurus` command reads its flags, run as agents run it.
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

describe("flags", () => {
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
