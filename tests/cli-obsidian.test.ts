// The `simplesaurus` command on an Obsidian note, run as agents run it,
// against a library in a temporary folder: front matter (Properties) stays
// at the top and out of titles and headings; wikilinks stay as written.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let bundle = "";
beforeAll(() => {
  bundle = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "ss-cli-")), "simplesaurus.mjs");
  buildSync({ entryPoints: [fileURLToPath(new URL("../cli/simplesaurus.ts", import.meta.url))], bundle: true, platform: "node", format: "esm", target: "node20", outfile: bundle, loader: { ".md": "text" }, logLevel: "warning" });
});

function library(files: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(path.join(home, "config", "simplesaurus"), { recursive: true });
  fs.writeFileSync(path.join(home, "config", "simplesaurus", "config.json"), JSON.stringify({ library: lib }));
  for (const [id, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
    fs.writeFileSync(path.join(lib, id), text);
  }
  const run = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: { ...process.env, HOME: home, XDG_CONFIG_HOME: path.join(home, "config") }, encoding: "utf8", input });
    return { out: r.stdout, err: r.stderr, code: r.status };
  };
  const read = (id: string) => fs.readFileSync(path.join(lib, id), "utf8");
  return { run, read };
}

const FRONT = "---\ntitle: Something else\n# not a heading\ntags: [a, b]\n---\n";

describe("front matter from the command line", () => {
  it("append keeps it at the top, byte for byte, and export keeps it in Markdown", () => {
    const { run, read } = library({ "note.md": `${FRONT}\n# Note\n\nSee [[Other|it]].\n\n<!-- simplesaurus:layout a4 -->\n` });
    expect(run("More with [[Third]].", "append", "note").code).toBe(0);
    expect(read("note.md")).toBe(`${FRONT}\n# Note\n\nSee [[Other|it]].\n\nMore with [[Third]].\n\n<!-- simplesaurus:layout a4 -->\n`);
    expect(run("", "export", "note").out).toBe(`${FRONT}\n# Note\n\nSee [[Other|it]].\n\nMore with [[Third]].\n`);
  });

  it("write keeps it at the top unless the new text has its own, and the title is the heading", () => {
    const { run, read } = library({ "note.md": `${FRONT}# Note\n\nOld.\n` });
    const r = run("# Note\n\nNew.\n", "write", "note");
    expect(r).toMatchObject({ out: "note.md\n", code: 0 });
    expect(read("note.md")).toBe(`${FRONT}# Note\n\nNew.\n`);
    expect(run("---\ntags: [c]\n---\n\n# Note\n\nNewer.\n", "write", "note").code).toBe(0);
    expect(read("note.md")).toBe("---\ntags: [c]\n---\n\n# Note\n\nNewer.\n");
  });

  it("section commands and the outline skip it", () => {
    const { run, read } = library({ "note.md": `${FRONT}\n# Note\n\n## Part\n\nText.\n` });
    expect(run("", "outline", "note").out).toBe("# Note  (0 words)\n  ## Part  (1 words)\n");
    expect(run("More.", "section", "note", "Part", "--append").code).toBe(0);
    expect(read("note.md")).toBe(`${FRONT}\n# Note\n\n## Part\n\nText.\n\nMore.\n`);
  });
});
