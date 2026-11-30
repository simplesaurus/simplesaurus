// @vitest-environment jsdom
// The editor's behaviour, compared in the inline form (review/file-form.ts writes the file form).
import { reviewIn } from "../src/review/file-form";
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { highlightMark } from "../src/highlight";
import { lines } from "../src/selection-ink";

async function editor(md: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, md);
      c = ctx;
    })
    .use(commonmark).use(gfm).use(reviewSchema).use(highlightMark).use(reviewPlugin())
    .create();
  await new Promise((r) => setTimeout(r));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => reviewIn(fileMarkdown(c, view.state.doc)).trim() };
}

describe("highlighting", () => {
  it("loads <mark> as a highlight and writes it back unchanged", async () => {
    const { view, file } = await editor("Keep <mark>this part</mark> in mind.");
    expect(view.dom.querySelector("mark.highlight")?.textContent).toBe("this part");
    expect(file()).toBe("Keep <mark>this part</mark> in mind.");
  });

  it("works alongside notes and suggestions", async () => {
    const md = "A ​<!--note: check-->very <mark>important</mark> claim<!--/note--> here.";
    const { file } = await editor(md);
    expect(file()).toBe("A <!--note: check-->very <mark>important</mark> claim<!--/note--> here.");
  });
});

describe("selection ink", () => {
  it("joins the pieces of a line into one stroke, one per line", () => {
    const r = (left: number, right: number, top: number, bottom: number) => ({ left, right, top, bottom });
    // a line made of plain, bold and plain text, then a second line
    const out = lines([r(100, 180, 10, 30), r(180, 230, 9, 31), r(230, 400, 10, 30), r(80, 200, 34, 54)]);
    expect(out).toEqual([r(100, 400, 9, 31), r(80, 200, 34, 54)]);
  });
});
