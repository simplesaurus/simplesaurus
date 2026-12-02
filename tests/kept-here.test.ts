// Documents kept on this computer: the hidden line that says so
// (src/format/meta.ts, read by src-tauri/src/kept.rs), and the command.
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";
import { buildSync } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { homeFor } from "./cli-home";
import { SYNC_OFF, keepHere, keptHere, metaToEnd, stripMeta, cleanMarkdown } from "../src/format/meta";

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

describe("a document kept on this computer", () => {
  it("says so in a hidden line at the end, in the spelling the app's Rust side reads", () => {
    // kept.rs has the same text as DOC_MARK.
    expect(SYNC_OFF).toBe("<!-- simplesaurus:sync off -->");
    const md = "# Diary\n\nText.\n\n<!-- simplesaurus:layout a4 -->\n";
    expect(keptHere(md)).toBe(false);
    const kept = keepHere(md, true);
    expect(kept).toBe(`# Diary\n\nText.\n\n<!-- simplesaurus:layout a4 -->\n\n${SYNC_OFF}\n`);
    expect(keptHere(kept)).toBe(true);
    expect(keepHere(kept, true)).toBe(kept);
    expect(keepHere(kept, false)).toBe(md);
  });

  it("stays kept through a save, and the line isn't part of what is exported", () => {
    const typedEarly = `# Diary\n\n${SYNC_OFF}\n\nText.\n`;
    expect(metaToEnd(typedEarly)).toBe(`# Diary\n\nText.\n\n${SYNC_OFF}\n`);
    expect(stripMeta(typedEarly)).toBe("# Diary\n\nText.\n");
    expect(cleanMarkdown(typedEarly)).toBe("# Diary\n\nText.\n");
  });
});

describe("simplesaurus sync", () => {
  it("shows and sets whether a document syncs", () => {
    const { run, read } = library({ "diary.md": "# Diary\n\nText.\n" });
    expect(run("", "sync", "diary").out.trim()).toBe("on");
    expect(run("", "sync", "diary", "off").code).toBe(0);
    expect(read("diary.md")).toBe(`# Diary\n\nText.\n\n${SYNC_OFF}\n`);
    expect(run("", "sync", "diary").out.trim()).toBe("off");
    expect(run("", "sync", "diary", "maybe").code).not.toBe(0);
    expect(run("", "sync", "diary", "on").code).toBe(0);
    expect(read("diary.md")).toBe("# Diary\n\nText.\n");
  });

  it("new text for a kept document can't put it back into sync", () => {
    const { run, read } = library({ "diary.md": `# Diary\n\nText.\n\n${SYNC_OFF}\n` });
    expect(run("# Diary\n\nAll new.\n", "write", "diary").code).toBe(0);
    expect(read("diary.md")).toBe(`# Diary\n\nAll new.\n\n${SYNC_OFF}\n`);
    expect(run("More.", "append", "diary").code).toBe(0);
    expect(keptHere(read("diary.md"))).toBe(true);
    expect(read("diary.md")).toContain("More.");
  });
});
