// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { cellInfo, setColumnAlign, tableTools } from "../src/table-tools";

const TABLE = "| a | b |\n| - | - |\n| 1 | 2 |";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
      c = ctx;
    })
    .use(commonmark).use(gfm).use(tableTools)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  const inCell = (text: string) => {
    let p = -1;
    view.state.doc.descendants((n, pos) => {
      if (p < 0 && n.isText && n.text === text) p = pos + text.length;
    });
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, p)));
  };
  const key = (k: string, mods: KeyboardEventInit = {}) =>
    view.dom.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods }));
  return { view, ctx: () => c, inCell, key, md: () => e.action(getMarkdown()).trim() };
}

describe("table editing", () => {
  it("Enter moves to the cell below instead of leaving the table", async () => {
    const t = await editor(TABLE);
    t.inCell("a");
    t.key("Enter");
    expect(cellInfo(t.view.state)).toMatchObject({ row: 1, col: 0 });
  });

  it("Enter on the bottom row adds a row", async () => {
    const t = await editor(TABLE);
    t.inCell("2");
    t.key("Enter");
    expect(cellInfo(t.view.state)).toMatchObject({ row: 2, col: 1, rows: 3 });
  });

  it("Tab in the last cell adds a row and goes to its first cell", async () => {
    const t = await editor(TABLE);
    t.inCell("2");
    t.key("Tab");
    expect(cellInfo(t.view.state)).toMatchObject({ row: 2, col: 0, rows: 3 });
    t.view.dispatch(t.view.state.tr.insertText("3"));
    expect(t.md()).toMatch(/\| 3 +\| +\|$/);
  });

  it("aligns a whole column", async () => {
    const t = await editor(TABLE);
    t.inCell("1");
    setColumnAlign(t.view, "right");
    expect(t.md()).toMatch(/\| -+: \| -+ \|/);
  });
});
