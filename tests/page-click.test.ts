// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { pageClick } from "../src/page-click";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark).use(gfm).use(pageClick)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  // jsdom has no layout: every block's bottom is 0, so y=500 is "below".
  const clickBelow = () => view.dom.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0, clientY: 500 }));
  return { view, clickBelow, md: () => e.action(getMarkdown()).trim() };
}

const textBeforeCursor = (view: import("@milkdown/kit/prose/view").EditorView) => {
  const $c = view.state.selection.$from;
  return $c.parent.textContent.slice(0, $c.parentOffset);
};

describe("clicking below the last line", () => {
  it("goes to the end of the text, past hidden metadata and references", async () => {
    const { view, clickBelow } = await editor(
      "# Title\n\nFirst.\n\nLast line[^a].\n\n[^a]: Ref.\n\n<!-- simplesaurus:archive\nhttps://a.io https://web.archive.org/web/1/https://a.io\n-->",
    );
    view.dispatch(view.state.tr.setSelection(TextSelection.atStart(view.state.doc)));
    clickBelow();
    // The footnote marker has no text, so the paragraph reads "Last line."
    expect(textBeforeCursor(view)).toBe("Last line.");
  });

  it("adds a line after a final table so there is somewhere to type", async () => {
    const { view, clickBelow, md } = await editor("Intro.\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n<!-- simplesaurus:diagram tree 00\nx\n-->");
    clickBelow();
    expect(view.state.selection.$from.parent.type.name).toBe("paragraph");
    expect(view.state.selection.$from.parent.textContent).toBe("");
    view.dispatch(view.state.tr.insertText("After the table."));
    expect(md()).toMatch(/\| 1 +\| 2 +\|\n\nAfter the table\.\n\n<!-- simplesaurus:diagram/);
  });
});
