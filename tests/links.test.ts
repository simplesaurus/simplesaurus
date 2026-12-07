// Links between documents kept working when a document's path changes
// (cli/links.ts). The cases in tests/link-vectors.json are run by the app's
// copy too (cargo test, src-tauri/src/links.rs), so both agree.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { relink, relinkLibrary } from "../cli/links";

interface Case { name: string; ids: string[]; moves: Record<string, string>; titles?: Record<string, string>; doc: string; text: string; want: string }
const { cases } = JSON.parse(fs.readFileSync(new URL("./link-vectors.json", import.meta.url), "utf8")) as { cases: Case[] };

describe("links follow a document to its new path", () => {
  for (const c of cases) {
    it(c.name, () => {
      const titles = new Map(Object.entries(c.titles ?? {}).map(([title, id]) => [title.toLowerCase(), id]));
      expect(relink(c.text, c.doc, new Map(Object.entries(c.moves)), c.ids, undefined, titles)).toBe(c.want);
    });
  }
});

describe("relinking the library", () => {
  const library = (files: Record<string, string>) => {
    const lib = fs.mkdtempSync(path.join(os.tmpdir(), "ss-links-"));
    for (const [id, text] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(lib, id)), { recursive: true });
      fs.writeFileSync(path.join(lib, id), text);
    }
    return lib;
  };
  const read = (lib: string, id: string) => fs.readFileSync(path.join(lib, id), "utf8");

  it("rewrites the documents that link to a moved one, and says which", () => {
    const lib = library({ "work/plan.md": "# Plan\n\n[n](notes.md)\n", "notes.md": "[[plan]] [p](plan.md)\n", "other.md": "Nothing.\n" });
    // plan.md has just been moved into work/.
    const changed = relinkLibrary(lib, new Map([["plan.md", "work/plan.md"]]));
    expect(changed.sort()).toEqual(["notes.md", "work/plan.md"]);
    expect(read(lib, "notes.md")).toBe("[[plan]] [p](work/plan.md)\n");
    expect(read(lib, "work/plan.md")).toBe("# Plan\n\n[n](../notes.md)\n");
    expect(read(lib, "other.md")).toBe("Nothing.\n");
  });

  it("leaves the trash alone, and the organisation's folder unless the move is in it", () => {
    const lib = library({
      "project-plan.md": "# Project plan\n",
      "Templates/t.md": "[[plan]]\n",
      ".trash/123-notes.md": "[[plan]]\n",
      "Acme/shared.md": "[[plan]]\n",
      ".simplesaurus/org": "Acme",
    });
    expect(relinkLibrary(lib, new Map([["plan.md", "project-plan.md"]]))).toEqual(["Templates/t.md"]);
    expect(read(lib, "Templates/t.md")).toBe("[[project-plan]]\n");
    expect(read(lib, ".trash/123-notes.md")).toBe("[[plan]]\n");
    expect(read(lib, "Acme/shared.md")).toBe("[[plan]]\n");
    // A document of the organisation's folder renamed: its links there follow.
    fs.renameSync(path.join(lib, "project-plan.md"), path.join(lib, "Acme/project-plan.md"));
    expect(relinkLibrary(lib, new Map([["project-plan.md", "Acme/project-plan.md"]]))).toEqual([]);
    fs.writeFileSync(path.join(lib, "Acme/shared.md"), "[[Acme/project-plan]]\n");
    fs.mkdirSync(path.join(lib, "Acme/Plans"));
    fs.renameSync(path.join(lib, "Acme/project-plan.md"), path.join(lib, "Acme/Plans/project-plan.md"));
    expect(relinkLibrary(lib, new Map([["Acme/project-plan.md", "Acme/Plans/project-plan.md"]]))).toEqual(["Acme/shared.md"]);
    expect(read(lib, "Acme/shared.md")).toBe("[[Acme/Plans/project-plan]]\n");
  });
});
