// Writing library files from the command line (cli/files.ts): whole files,
// and trash names that never collide, as the app does.
import { afterEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Changed, moveToTrash, writeWhole } from "../cli/files";

const library = () => fs.mkdtempSync(path.join(os.tmpdir(), "ss-files-"));

describe("simplesaurus writes files whole", () => {
  afterEach(() => vi.restoreAllMocks());

  it("leaves nothing beside the document", () => {
    const lib = library();
    const doc = path.join(lib, "notes.md");
    fs.writeFileSync(doc, "# Notes\n\nOld.\n");
    writeWhole(doc, "# Notes\n\nNew.\n");
    expect(fs.readFileSync(doc, "utf8")).toBe("# Notes\n\nNew.\n");
    expect(fs.readdirSync(lib)).toEqual(["notes.md"]);
    fs.rmSync(lib, { recursive: true });
  });

  it("doesn't write over a file that no longer holds what the command read", () => {
    const lib = library();
    const doc = path.join(lib, "notes.md");
    fs.writeFileSync(doc, "# Notes\n\nAs the command read it.\n");
    // Simplesaurus saved the person's typing meanwhile.
    fs.writeFileSync(doc, "# Notes\n\nTyped since.\n");
    expect(() => writeWhole(doc, "# Notes\n\nAs the command read it.\n\nAdded.\n", "# Notes\n\nAs the command read it.\n")).toThrow(Changed);
    expect(fs.readFileSync(doc, "utf8")).toBe("# Notes\n\nTyped since.\n");
    expect(fs.readdirSync(lib)).toEqual(["notes.md"]);
    // Unchanged, it is written.
    writeWhole(doc, "# Notes\n\nTyped since.\n\nAdded.\n", "# Notes\n\nTyped since.\n");
    expect(fs.readFileSync(doc, "utf8")).toBe("# Notes\n\nTyped since.\n\nAdded.\n");
    fs.rmSync(lib, { recursive: true });
  });

  it("leaves the old text when a write fails part-way", () => {
    const lib = library();
    const doc = path.join(lib, "notes.md");
    fs.writeFileSync(doc, "# Notes\n\nOld.\n");
    // The disk fills up after the file is opened.
    const full = () => {
      throw new Error("ENOSPC: no space left on device");
    };
    vi.spyOn(fs, "writeSync").mockImplementation(full);
    vi.spyOn(fs, "writeFileSync").mockImplementation((f) => {
      fs.truncateSync(f as string);
      full();
    });
    expect(() => writeWhole(doc, "# Notes\n\nNew.\n")).toThrow("no space");
    vi.restoreAllMocks();
    expect(fs.readFileSync(doc, "utf8")).toBe("# Notes\n\nOld.\n");
    expect(fs.readdirSync(lib)).toEqual(["notes.md"]);
    fs.rmSync(lib, { recursive: true });
  });
});

describe("simplesaurus delete", () => {
  it("keeps every deleted document, even two with one trash name in the same second", () => {
    const lib = library();
    const put = (id: string, text: string) => {
      fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
      fs.writeFileSync(path.join(lib, id), text);
    };
    const now = Date.UTC(2026, 10, 23, 12);
    put("a/b.md", "# One\n");
    const first = moveToTrash(lib, "a/b.md", path.join(lib, "a/b.md"), now);
    put("a-b.md", "# Two\n");
    const second = moveToTrash(lib, "a-b.md", path.join(lib, "a-b.md"), now);
    put("a-b.md", "# Three\n");
    const third = moveToTrash(lib, "a-b.md", path.join(lib, "a-b.md"), now);
    expect(new Set([first, second, third]).size).toBe(3);
    const trash = path.join(lib, ".trash");
    expect([first, second, third].map((n) => fs.readFileSync(path.join(trash, n), "utf8"))).toEqual(["# One\n", "# Two\n", "# Three\n"]);
    const index = JSON.parse(fs.readFileSync(path.join(trash, ".index.json"), "utf8"));
    expect([first, second, third].map((n) => index[n].original)).toEqual(["a/b.md", "a-b.md", "a-b.md"]);
    // Named as the app names them (trash.rs `put`).
    expect(second).toBe(`${Math.floor(now / 1000)}-2-a-b.md`);
    expect(fs.readdirSync(trash).filter((n) => n.endsWith(".saving"))).toEqual([]);
    fs.rmSync(lib, { recursive: true });
  });
});
