// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { markExit } from "../src/mark-exit";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark).use(gfm).use(markExit)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  const endOfFirst = () => {
    const p = view.state.doc.child(0);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p.nodeSize - 1)));
  };
  const arrowRight = () => view.someProp("handleKeyDown", (f) => f(view, new KeyboardEvent("keydown", { key: "ArrowRight" })));
  const type = (t: string) => view.dispatch(view.state.tr.insertText(t));
  return { view, endOfFirst, arrowRight, type, md: () => e.action(getMarkdown()).trim() };
}

describe("→ at the end of formatted text", () => {
  it("without it, typing continues the strikethrough", async () => {
    const t = await editor("Keep ~~gone~~");
    t.endOfFirst();
    t.type(" more");
    expect(t.md()).toBe("Keep ~~gone more~~");
  });

  it("→ steps out, so the next text is plain", async () => {
    const t = await editor("Keep ~~gone~~\n\nNext");
    t.endOfFirst();
    expect(t.view.dom.querySelector(".mark-exit-hint")).toBeNull();
    expect(t.arrowRight()).toBe(true);
    expect(t.view.dom.querySelector(".mark-exit-hint")).not.toBeNull(); // the grey underscore
    t.type(" more");
    expect(t.view.dom.querySelector(".mark-exit-hint")).toBeNull();
    expect(t.md()).toBe("Keep ~~gone~~ more\n\nNext");
  });

  it("a second → moves on as usual", async () => {
    const t = await editor("Keep **bold**\n\nNext");
    t.endOfFirst();
    expect(t.arrowRight()).toBe(true);
    expect(t.arrowRight()).toBeFalsy(); // not handled: the cursor moves normally
  });

  it("does nothing in plain text", async () => {
    const t = await editor("Plain text");
    t.endOfFirst();
    expect(t.arrowRight()).toBeFalsy();
  });
});
