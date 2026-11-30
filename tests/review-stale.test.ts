// @vitest-environment jsdom
// A suggestion the app couldn't place (review/stale.ts): marked, and removable.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { staleReviewPlugin } from "../src/review/stale";
import { forEditor } from "../src/format/meta";

describe("a suggestion that can't be placed", () => {
  it("is marked in the editor, and Remove takes it out", async () => {
    const root = document.createElement("div");
    document.body.append(root);
    const md = "# T\n\nIt is fast. It is fast again.\n\n> **Suggested edit:** “is fast” → “is slow”\n\n> **Note on “again”:** Why?\n";
    const e = await Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, forEditor(md));
      })
      .use(commonmark).use(gfm).use(staleReviewPlugin)
      .create();
    const view = e.action((ctx) => ctx.get(editorViewCtx));
    // The note was placed (its words are there once); the edit wasn't.
    const bars = view.dom.querySelectorAll(".stale-review");
    expect(bars).toHaveLength(1);
    bars[0].querySelector("button")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(e.action(getMarkdown())).not.toContain("Suggested edit");
  });
});
