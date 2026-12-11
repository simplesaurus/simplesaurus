// The `simplesaurus` command on an Obsidian note, run as agents run it,
// against a library in a temporary folder: front matter (Properties) stays
// at the top and out of titles and headings; wikilinks stay as written.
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

function library(files: Record<string, string>) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "ss-home-"));
  const lib = path.join(home, "lib");
  fs.mkdirSync(homeFor(home).config, { recursive: true });
  fs.writeFileSync(path.join(homeFor(home).config, "config.json"), JSON.stringify({ library: lib }));
  for (const [id, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
    fs.writeFileSync(path.join(lib, id), text);
  }
  const run = (input: string, ...args: string[]) => {
    const r = spawnSync(process.execPath, [bundle, ...args], { env: homeFor(home).env, encoding: "utf8", input });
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

it("exports a shared-library note for Obsidian without rewriting vault syntax or touching the originals", () => {
  const body = `${FRONT}\n# Note\n\n[Other](sub/Other.md) and [[sub/Other#Heading|alias]].\n\n![[drawing.png]]\n\n> [!tip]- Fold me\n> Text ^block-id\n\n<details data-kind="tip">\n<summary>More</summary>\nSome <mark>HTML</mark>.\n</details>\n\n\`\`\`dataview\nLIST FROM #work\n\`\`\`\n`;
  const note = `${body}\n<!-- simplesaurus:layout a4 -->\n`;
  const settings = '{"showFrontmatter":true}';
  const { run, read } = library({ "note.md": note, "sub/Other.md": "# Heading\n", ".obsidian/app.json": settings });
  expect(run("", "export", "note", "--for", "obsidian")).toMatchObject({ code: 0, out: body });
  expect(read("note.md")).toBe(note);
  expect(read(".obsidian/app.json")).toBe(settings);
});
