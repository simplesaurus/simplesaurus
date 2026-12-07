// @vitest-environment jsdom
// Typing a heading as a line with a row of "=" under it (src/underline-heading.ts).
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, serializerCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { TextSelection } from "@milkdown/kit/prose/state";
import { underlineHeading, underlineToHeading, underlines } from "../src/underline-heading";

const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => [rect] as never;
Range.prototype.getBoundingClientRect = () => rect as never;
Element.prototype.getClientRects = () => [rect] as never;

async function open(md: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make().config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, md); c = ctx; }).use(commonmark).use(underlineHeading).create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  const enterAtEndOf = (block: number) => {
    let pos = 0;
    for (let i = 0; i < block; i++) pos += view.state.doc.child(i).nodeSize;
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos + view.state.doc.child(block).nodeSize - 1)));
    // (The rule itself: the editor's own Enter answers when it doesn't.)
    return underlineToHeading(view.state, view.dispatch);
  };
  return { view, enterAtEndOf, file: () => c.get(serializerCtx)(view.state.doc) };
}

describe("a row of = under a line of text", () => {
  it("is three or more = and nothing else", () => {
    expect([underlines("==="), underlines(" ======== "), underlines("=="), underlines("=== x"), underlines("---")]).toEqual([true, true, false, false, false]);
  });

  it("makes the line above a heading on Enter, and leaves the cursor on an empty line under it", async () => {
    const { view, enterAtEndOf, file } = await open("Restructured text\n\n\\=====================\n\nAfter.\n");
    expect(enterAtEndOf(1)).toBe(true);
    expect(file()).toContain("# Restructured text\n");
    expect(file()).not.toContain("=");
    const kinds: string[] = [];
    view.state.doc.forEach((n) => kinds.push(n.type.name));
    expect(kinds).toEqual(["heading", "paragraph", "paragraph"]);
    expect(view.state.doc.child(0).attrs.level).toBe(1);
    expect(view.state.doc.child(0).textContent).toBe("Restructured text");
    expect(view.state.doc.child(1).content.size).toBe(0);
    expect(view.state.selection.$head.parent).toBe(view.state.doc.child(1));
  });

  it("is left alone with nothing above it, under a heading, or when it isn't the whole line", async () => {
    const first = await open("\\=====\n\nText.\n");
    expect(first.enterAtEndOf(0)).toBe(false);
    const under = await open("# Title\n\n\\=====\n");
    expect(under.enterAtEndOf(1)).toBe(false);
    const more = await open("Text.\n\n\\===== and words\n");
    expect(more.enterAtEndOf(1)).toBe(false);
  });
});
