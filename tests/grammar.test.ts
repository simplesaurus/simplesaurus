// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { checkableBlocks, forgetOld, severity } from "../src/grammar";

async function doc(md: string) {
  const root = document.createElement("div");
  const e = await Editor.make().config((c) => { c.set(rootCtx, root); c.set(defaultValueCtx, md); }).use(commonmark).use(gfm).create();
  return e.action((c) => c.get(editorViewCtx)).state.doc;
}

describe("what gets checked", () => {
  it("paragraphs and headings, not code, bibliography entries or web addresses", async () => {
    const d = await doc("# Title here\n\nSee `teh code` and https://exampel.com/x now[^a].\n\n```\nteh\n```\n\n[^a]: Wrnog entry.");
    const blocks = checkableBlocks(d);
    expect(blocks.map((b) => b.text.trim().replace(/\s+/g, " "))).toEqual(["Title here", "See and now ."]);
    // offsets are the document's: the masked text keeps its length
    expect(blocks[1].text.length).toBe(d.child(1).content.size);
  });
});

describe("what is remembered per paragraph", () => {
  it("is never the document's own that is forgotten, however long it is", async () => {
    const d = await doc("One here.\n\nTwo here.\n\nThree here.");
    const kept = new Map([["One here.", 1], ["Two here.", 2], ["Three here.", 3], ["Gone now.", 4], ["Gone too.", 5]]);
    forgetOld(kept, 5, d);
    expect(kept.size).toBe(5); // within the limit: nothing forgotten
    forgetOld(kept, 2, d);
    // Over it: what the document has stays (more than the limit), the rest goes.
    expect([...kept.keys()]).toEqual(["One here.", "Two here.", "Three here."]);
  });
});

describe("severity", () => {
  it("correctness is red, clarity blue", () => {
    expect(severity("Spelling")).toBe("correctness");
    expect(severity("Repetition")).toBe("clarity");
  });
});
