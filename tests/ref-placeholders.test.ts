// @vitest-environment jsdom
// References written as placeholders ([[sec:Words]], [[tbl:id]]) become
// references in the app: when the file is opened, and when one is typed.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { metaHide } from "../src/meta-blocks";
import { obsidianStringify } from "../src/obsidian";
import { forEditor, metaToEnd, resolvePlaceholders } from "../src/format/meta";
import { normalise } from "../cli/core";
import { headingsPlugin } from "../src/headings-plugin";
import { numberedPlugin } from "../src/numbered-plugin";
import { figurePlugin } from "../src/figure-plugin";
import { refPlaceholders } from "../src/ref-placeholders";

async function app(fileText: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, forEditor(fileText)); c = ctx; })
    .config(obsidianStringify)
    .config((ctx) => ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const })))
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(figurePlugin).use(numberedPlugin).use(headingsPlugin).use(refPlaceholders)
    .create();
  await new Promise((r) => setTimeout(r, 20));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

const DOC = `# Guide

## 1. How to read this guide

Start with [[sec:The parts]], or go to [[sec:Codemap]]. [[sec:Nowhere]] stays.

## 2. The parts

Text.

## 3. Codemap

Text.
`;

describe("reference placeholders in the app", () => {
  it("are references once the file is opened, as the command's save writes them", async () => {
    const { file } = await app(DOC);
    expect(file()).toContain("Start with [Section 2](#2-the-parts), or go to [Section 3](#3-codemap). [[sec:Nowhere]] stays.");
    expect(file()).toBe(normalise(DOC));
  });

  it("a file with none is opened as it is", () => {
    const plain = DOC.replace(/\[\[sec:[^\]]+\]\]/g, "x");
    expect(resolvePlaceholders(plain)).toBe(plain);
  });

  /** The place just after "See " in the paragraph "See it". */
  const after = (doc: import("@milkdown/kit/prose/model").Node) => {
    let pos = -1;
    doc.descendants((n, p) => { if (n.isText && n.text!.startsWith("See it")) pos = p + 4; });
    return pos;
  };

  it("one typed becomes a reference when its brackets close", async () => {
    const { view, file } = await app(DOC.replace(/Start with.*\n/, "See it\n"));
    let pos = after(view.state.doc);
    for (const ch of "[[sec:codemap]") view.dispatch(view.state.tr.insertText(ch, pos++));
    expect(view.state.doc.textContent).toContain("See [[sec:codemap]it");
    view.dispatch(view.state.tr.insertText("]", pos));
    expect(file()).toContain("See [Section 3](#3-codemap)it");
  });

  it("one pasted in a paragraph becomes a reference; one in code stays", async () => {
    const { view, file } = await app(DOC.replace(/Start with.*\n/, "See it\n\n`[[sec:Codemap]]`\n"));
    view.dispatch(view.state.tr.insertText("[[sec:The parts]] then ", after(view.state.doc)));
    expect(file()).toContain("See [Section 2](#2-the-parts) then it");
    expect(file()).toContain("`[[sec:Codemap]]`");
  });

  it("in a document without numbers, a section reference reads as its heading", async () => {
    const { file } = await app("# T\n\nSee [[sec:Method]].\n\n## Method\n\nText.\n");
    expect(file()).toContain("See [Method](#method).");
  });

  it("a table placeholder becomes its numbered reference", async () => {
    const src = "# T\n\nAs [[tbl:sizes]] shows.\n\n*Table 1.* Sizes\n\n| a |\n|---|\n| 1 |\n";
    const { file } = await app(src);
    expect(file()).toContain("As [Table 1](#tbl-sizes) shows.");
  });

  it("one that points at nothing stays as written", async () => {
    const { file } = await app("# T\n\nAs [[tbl:gone]] and [[fig:none]] show.\n");
    expect(file()).toContain("As [[tbl:gone]] and [[fig:none]] show.");
  });
});
