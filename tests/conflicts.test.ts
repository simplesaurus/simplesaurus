// @vitest-environment jsdom
// The conflict editor's resolving (src/conflicts.ts), on text a merge wrote
// (src-tauri/src/merge.rs), as the editor gives the document back.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { fileMarkdown, reviewPlugin } from "../src/review/plugin";
import { metaToEnd } from "../src/format/meta";
import { invoke } from "@tauri-apps/api/core";
import { clashesIn, resolveText, waiting, type Clash } from "../src/conflicts";

// As merge.rs writes a clash (its test "two computers work apart").
const clash: Clash = {
  base: "Second.",
  ours: "Second, B's way.",
  theirs: "Second, A's way.",
  merged: "Second, <!--del-->B's <!--/del--><!--add: A's -->way.",
};
const merged = `# Notes\n\nFirst, from A.\n\n${clash.merged}\n\nThird, from B.\n`;

describe("resolving a clash", () => {
  it("puts the chosen text where the merge wrote its suggestion", () => {
    expect(resolveText(merged, clash, clash.theirs)).toBe("# Notes\n\nFirst, from A.\n\nSecond, A's way.\n\nThird, from B.\n");
    expect(resolveText(merged, clash, `${clash.ours}\n${clash.theirs}`)).toContain("Second, B's way.\nSecond, A's way.");
    expect(resolveText(merged.replace(/\n/g, "\r\n"), clash, clash.ours)).toBe("# Notes\r\n\r\nFirst, from A.\r\n\r\nSecond, B's way.\r\n\r\nThird, from B.\r\n");
  });

  it("leaves a place already dealt with by hand", () => {
    expect(resolveText("# Notes\n\nSecond, both ways.\n", clash, clash.ours)).toBeNull();
    expect(waiting({ path: "n.md", from: "A", at: 0, clashes: [clash] }, "# Notes\n")).toEqual([]);
  });

  it("clears nothing when the document closed while its clashes were read", async () => {
    const rec = { path: "n.md", from: "A", at: 0, clashes: [clash] };
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => (calls.push(cmd), cmd === "conflict_get" ? rec : null));
    expect(await clashesIn("n.md", () => null)).toBeNull();
    expect(calls).toEqual(["conflict_get"]);
    // Still open, with the place already sorted out by hand: cleared.
    expect(await clashesIn("n.md", () => "# Notes\n")).toBeNull();
    expect(calls).toContain("conflict_clear");
  });

  it("finds the merge's text in the document as the editor saves it", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    let ctxRef!: Ctx;
    const e = await Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, merged);
        ctxRef = ctx;
      })
      .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin())
      .create();
    await new Promise((r) => setTimeout(r));
    const view = e.action((ctx) => ctx.get(editorViewCtx));
    const saved = metaToEnd(fileMarkdown(ctxRef, view.state.doc));
    expect(saved).toContain(clash.merged);
    expect(waiting({ path: "n.md", from: "A", at: 0, clashes: [clash] }, saved)).toHaveLength(1);
  });
});
