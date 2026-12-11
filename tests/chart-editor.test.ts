// @vitest-environment jsdom
// Charts in the editor (diagrams/plugin.ts with chart-file.ts): every chart
// is saved as its drawing with its source under it, in one block. An older
// file's chart (its drawing alone, a line chart's numbers in a table) is
// written that way when the file is opened, and is still understood should
// one reach the editor as it was.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import { diagrams, detachDiagram, findLinks, insertDiagram, updateDiagram } from "../src/diagrams/plugin";
import { render } from "../src/diagrams/render";
import { diagramFence, lineTable } from "../src/diagrams/chart-file";
import { forEditor, metaToEnd } from "../src/format/meta";

const LINE = "x: 1, 2, 4\nMeasured: 1, 1.9, 3.4";
const BAR = "Postgres: 120 ms\nMySQL: 95 ms";

/** An editor on a file, opened as the app opens it; `asItIs`: without what
 *  opening does to the file (forEditor). */
async function editor(markdown: string, asItIs = false) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, asItIs ? markdown : forEditor(markdown));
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

/** A line chart as files had it until 0.3.2: its drawing alone, its numbers in a table under it. */
const older = (source: string) => "```line\n" + render("line", source) + "\n```\n\n" + lineTable(source);

describe("charts in the editor", () => {
  it("a bar chart is saved as its drawing with its source under it", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    insertDiagram(a.view, "bar", BAR);
    expect(a.md()).toBe(`Before.\n\n${diagramFence("bar", BAR)}\n`);
    const link = findLinks(a.view.state.doc)[0]!;
    expect(link).toMatchObject({ kind: "bar", comment: -1, source: BAR, sourced: true, handEdited: false });
  });

  it("a line chart is saved the same way: no table is put under it", async () => {
    const a = await editor("Before.");
    atEnd(a.view);
    insertDiagram(a.view, "line", LINE);
    expect(a.md()).toBe(`Before.\n\n${diagramFence("line", LINE)}\n`);
    const link = findLinks(a.view.state.doc)[0]!;
    expect(link).toMatchObject({ kind: "line", source: LINE, sourced: true, handEdited: false });
    expect(link.table).toBeUndefined();
  });

  it("the dialog's changes are written in the block: the new drawing, and the new source under it", async () => {
    const a = await editor(`${diagramFence("line", LINE)}\n`);
    const next = "x: 1, 2\nOther: 5, 6";
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "line", next);
    expect(a.md()).toBe(`${diagramFence("line", next)}\n`);
    // To another kind too.
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "bar", BAR);
    expect(a.md()).toBe(`${diagramFence("bar", BAR)}\n`);
  });

  it("a file whose source was changed elsewhere is opened with the chart drawn from it", async () => {
    const next = "x: 1, 2, 4\nMeasured: 1, 1.9, 8";
    const a = await editor(`${diagramFence("line", LINE).replace(LINE, next)}\n`);
    expect(a.md()).toBe(`${diagramFence("line", next)}\n`);
    expect(findLinks(a.view.state.doc)[0]).toMatchObject({ source: next, handEdited: false });
  });

  it("a source typed over in the block says its drawing differs, until Edit draws it again", async () => {
    const a = await editor(`${diagramFence("bar", BAR)}\n`);
    let at = -1;
    a.view.state.doc.descendants((n, pos) => {
      if (n.isText) at = pos + n.text!.lastIndexOf("120 ms");
    });
    a.view.dispatch(a.view.state.tr.insertText("240", at, at + 3));
    const link = findLinks(a.view.state.doc)[0]!;
    expect(link).toMatchObject({ source: BAR.replace("120", "240"), handEdited: true });
    updateDiagram(a.view, link, link.kind, link.source);
    expect(a.md()).toBe(`${diagramFence("bar", BAR.replace("120", "240"))}\n`);
    expect(findLinks(a.view.state.doc)[0]!.handEdited).toBe(false);
  });

  it("deleting a chart leaves nothing of it", async () => {
    const a = await editor(`Text.\n\n${diagramFence("line", LINE)}\n\nAfter.\n`);
    const link = findLinks(a.view.state.doc)[0]!;
    const block = a.view.state.doc.nodeAt(link.block)!;
    a.view.dispatch(a.view.state.tr.delete(link.block, link.block + block.nodeSize));
    expect(a.md()).toBe("Text.\n\nAfter.\n");
  });

  it("made plain text, a chart is a plain code block of its drawing, its source gone", async () => {
    const a = await editor(`${diagramFence("line", LINE)}\n`);
    detachDiagram(a.view, findLinks(a.view.state.doc)[0]);
    expect(a.md()).toBe(`\`\`\`text\n${render("line", LINE)}\n\`\`\`\n`);
    expect(findLinks(a.view.state.doc)).toEqual([]);
  });
});

describe("an older file's line chart, its numbers in a table under it", () => {
  it("is opened as its drawing with the table's numbers as the source under it, the table gone", async () => {
    const a = await editor(`Text.\n\n${older(LINE)}\n\nAfter.\n`);
    expect(a.md()).toBe(`Text.\n\n${diagramFence("line", LINE)}\n\nAfter.\n`);
    const link = findLinks(a.view.state.doc)[0]!;
    expect(link).toMatchObject({ kind: "line", source: LINE, sourced: true, handEdited: false });
    expect(link.table).toBeUndefined();
  });

  it("with a number changed in the table elsewhere is opened drawn from the table as it now is", async () => {
    const a = await editor(`${older(LINE).replace("| 4  | 3.4      |", "| 4  | 8        |")}\n`);
    expect(a.md()).toBe(`${diagramFence("line", "x: 1, 2, 4\nMeasured: 1, 1.9, 8")}\n`);
  });

  it("reaching the editor as it was, is still read from its table, and a number edited there draws the chart again", async () => {
    const a = await editor(`${older(LINE)}\n`, true);
    const link = findLinks(a.view.state.doc)[0]!;
    expect(link).toMatchObject({ kind: "line", source: LINE, handEdited: false });
    expect(link.table).toBeGreaterThan(link.block);
    // The cell holding 3.4.
    let at = -1;
    a.view.state.doc.descendants((n, pos) => {
      if (n.isText && n.text === "3.4") at = pos;
    });
    a.view.dispatch(a.view.state.tr.insertText("8", at, at + 3));
    const want = "x: 1, 2, 4\nMeasured: 1, 1.9, 8";
    expect(findLinks(a.view.state.doc)[0]!.source).toBe(want);
    expect(a.view.state.doc.nodeAt(link.block)!.textContent).toBe(render("line", want));
  });

  it("reaching the editor as it was, the dialog's changes go under its drawing and its table is deleted", async () => {
    const a = await editor(`${older(LINE)}\n\nAfter.\n`, true);
    const next = "x: 1, 2\nOther: 5, 6";
    updateDiagram(a.view, findLinks(a.view.state.doc)[0]!, "line", next);
    expect(a.md()).toBe(`${diagramFence("line", next)}\n\nAfter.\n`);
    const link = findLinks(a.view.state.doc)[0]!;
    expect(link).toMatchObject({ source: next, sourced: true });
    expect(link.table).toBeUndefined();
  });

  it("reaching the editor as it was, deleting the chart deletes its table", async () => {
    const a = await editor(`Text.\n\n${older(LINE)}\n\nAfter.\n`, true);
    const link = findLinks(a.view.state.doc)[0]!;
    const block = a.view.state.doc.nodeAt(link.block)!;
    a.view.dispatch(a.view.state.tr.delete(link.block, link.block + block.nodeSize));
    expect(a.md()).toBe("Text.\n\nAfter.\n");
  });

  it("reaching the editor as it was and made plain text, is a plain code block and its table stays", async () => {
    const a = await editor(`${older(LINE)}\n`, true);
    detachDiagram(a.view, findLinks(a.view.state.doc)[0]);
    expect(a.md()).toBe(`\`\`\`text\n${render("line", LINE)}\n\`\`\`\n\n${lineTable(LINE)}\n`);
    expect(findLinks(a.view.state.doc)).toEqual([]);
  });
});
