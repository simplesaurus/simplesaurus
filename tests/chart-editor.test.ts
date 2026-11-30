// @vitest-environment jsdom
// Charts in the editor (diagrams/plugin.ts with chart-file.ts): no hidden
// source; a line chart's table drives its drawing.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { diagrams, detachDiagram, findLinks, insertDiagram, updateDiagram } from "../src/diagrams/plugin";
import { render } from "../src/diagrams/render";
import { chartBlock, lineTable } from "../src/diagrams/chart-file";
import { forEditor, metaToEnd } from "../src/format/meta";

const LINE = "x: 1, 2, 4\nMeasured: 1, 1.9, 3.4";
const BAR = "Postgres: 120 ms\nMySQL: 95 ms";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, forEditor(markdown));
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const }));
    })
    .use(commonmark)
    .use(gfm)
    .use(diagrams(() => {}))
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, md: () => metaToEnd(e.action(getMarkdown())) };
}

const atEnd = (view: Awaited<ReturnType<typeof editor>>["view"]) => view.dispatch(view.state.tr.setSelection(TextSelection.atEnd(view.state.doc)));

describe("charts in the editor", () => {
  it("a bar chart is saved as its drawing alone", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    insertDiagram(a.view, "bar", BAR);
    expect(a.md()).toBe(`Before.\n\n${chartBlock("bar", BAR)}\n`);
    const [link] = findLinks(a.view.state.doc);
    expect(link).toMatchObject({ kind: "bar", comment: -1, source: BAR, handEdited: false });
  });

  it("a line chart is saved with its table under it, which is its source", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    insertDiagram(a.view, "line", LINE);
    expect(a.md()).toBe(`Before.\n\n${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n`);
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ kind: "line", source: LINE });
  });

  it("editing a number in the table draws the chart again", async () => {
    const a = await editor(`${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n`);
    const link = findLinks(a.view.state.doc)[0];
    // The cell holding 3.4.
    let at = -1;
    a.view.state.doc.descendants((n, pos) => {
      if (n.isText && n.text === "3.4") at = pos;
    });
    a.view.dispatch(a.view.state.tr.insertText("8", at, at + 3));
    const want = "x: 1, 2, 4\nMeasured: 1, 1.9, 8";
    expect(findLinks(a.view.state.doc)[0].source).toBe(want);
    expect(a.view.state.doc.nodeAt(link.block)!.textContent).toBe(render("line", want));
  });

  it("the dialog's changes go to the table", async () => {
    const a = await editor(`${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n`);
    const next = "x: 1, 2\nOther: 5, 6";
    updateDiagram(a.view, findLinks(a.view.state.doc)[0], "line", next);
    expect(a.md()).toBe(`${chartBlock("line", next)}\n\n${lineTable(next)}\n`);
  });

  it("deleting a line chart deletes its table", async () => {
    const a = await editor(`Text.\n\n${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n\nAfter.\n`);
    const link = findLinks(a.view.state.doc)[0];
    const block = a.view.state.doc.nodeAt(link.block)!;
    a.view.dispatch(a.view.state.tr.delete(link.block, link.block + block.nodeSize));
    expect(a.md()).toBe("Text.\n\nAfter.\n");
  });

  it("made plain text, a chart is a plain code block and its table stays", async () => {
    const a = await editor(`${chartBlock("line", LINE)}\n\n${lineTable(LINE)}\n`);
    detachDiagram(a.view, findLinks(a.view.state.doc)[0]);
    expect(a.md()).toBe(`\`\`\`text\n${render("line", LINE)}\n\`\`\`\n\n${lineTable(LINE)}\n`);
    expect(findLinks(a.view.state.doc)).toEqual([]);
  });
});
