// @vitest-environment jsdom
// Numbered headings, section references and the contents list in the
// editor: what it saves is what the command's save would write.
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
import { forEditor, metaToEnd } from "../src/format/meta";
import { renumberHeadings } from "../src/headings";
import { headingsNumbered, addContentsUnder, contentsPrompts, headingsPlugin, insertContents, sectionsOf, setHeadingNumbers } from "../src/headings-plugin";

async function app(fileText: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, forEditor(fileText)); c = ctx; })
    .config(obsidianStringify)
    .config((ctx) => ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const })))
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(headingsPlugin)
    .create();
  await new Promise((r) => setTimeout(r, 20));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, root, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

const DOC = `# Paper

## Introduction

See [Method](#method) and [the goals](#goals).

### Goals

Text.

## Method

Text.
`;

describe("numbered headings in the editor", () => {
  it("a plain document is left as it is", async () => {
    const { view, file } = await app(DOC);
    expect(headingsNumbered(view.state.doc)).toBe(false);
    view.dispatch(view.state.tr.insertText("!", view.state.doc.content.size - 1));
    expect(file()).toBe(DOC.replace("Text.\n", "Text.\n").replace(/Text\.\n$/, "Text.!\n"));
    expect(sectionsOf(view.state.doc).map((s) => s.label)).toEqual(["Introduction", "Goals", "Method"]);
  });

  it("numbers on: headings, links and references, as the command writes them", async () => {
    const { view, file } = await app(DOC);
    setHeadingNumbers(view, true);
    expect(file()).toBe(renumberHeadings(DOC, true));
    expect(file()).toContain("See [Section 2](#2-method) and [the goals](#11-goals).");
    expect(sectionsOf(view.state.doc).map((s) => s.label)).toEqual(["Section 1", "Section 1.1", "Section 2"]);
    setHeadingNumbers(view, false);
    expect(file()).toBe(DOC);
  });

  it("typing a number on the first heading numbers them all; a new section renumbers", async () => {
    const { view, file } = await app(DOC);
    const first = view.state.doc.child(1);
    expect(first.textContent).toBe("Introduction");
    let pos = 0;
    view.state.doc.forEach((n, p) => { if (n === first) pos = p; });
    view.dispatch(view.state.tr.insertText("1 ", pos + 1));
    expect(file()).toContain("### 1.1 Goals");
    expect(file()).toContain("## 2 Method");
    // A heading added above the first joins the numbering.
    const { schema } = view.state;
    view.dispatch(view.state.tr.insert(pos, schema.nodes.heading.create({ level: 2 }, schema.text("Background"))));
    const out = file();
    expect(out).toContain("## 1 Background");
    expect(out).toContain("## 2 Introduction");
    expect(out).toContain("See [Section 3](#3-method) and [the goals](#21-goals).");
    expect(renumberHeadings(out)).toBe(out);
  });

  it("a contents list is inserted, kept in step, and saved as the command writes it", async () => {
    const { view, root, file } = await app(renumberHeadings(DOC, true));
    let pos = 0;
    view.state.doc.forEach((n, p) => { if (n.textContent === "1 Introduction") pos = p; });
    view.dispatch(view.state.tr.setSelection((view.state.selection.constructor as never as { near(p: unknown): never }).near(view.state.doc.resolve(pos + 1))));
    insertContents(view);
    let out = file();
    expect(out).toContain("## Contents\n\n<!-- simplesaurus:contents -->\n\n- [1 Introduction](#1-introduction)\n  - [1.1 Goals](#11-goals)\n- [2 Method](#2-method)\n\n## 1 Introduction");
    expect(renumberHeadings(out)).toBe(out);
    expect(root.querySelectorAll(".simplesaurus-meta")).toHaveLength(1);
    const { schema } = view.state;
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, schema.nodes.heading.create({ level: 2 }, schema.text("Results"))));
    out = file();
    expect(out).toContain("- [3 Results](#3-results)\n\n## 1 Introduction");
    expect(renumberHeadings(out)).toBe(out);
    // Opened again, nothing changes.
    const again = await app(out);
    expect(again.file()).toBe(out);
  });

  it("a heading that reads Contents is offered a contents list; accepting adds one that matches the headings", async () => {
    const { view, root, file } = await app(renumberHeadings(DOC, true));
    // Typed above the first heading, it joins the numbering.
    let at = 0;
    view.state.doc.forEach((n, p) => { if (n.textContent === "1 Introduction") at = p; });
    view.dispatch(view.state.tr.insert(at, view.state.schema.nodes.heading.create({ level: 2 }, view.state.schema.text("Table of contents"))));
    expect(view.state.doc.child(1).textContent).toBe("1 Table of contents");
    const prompts = contentsPrompts(view.state.doc);
    expect(prompts).toHaveLength(1);
    expect(root.querySelectorAll("h2 .typed-fence")).toHaveLength(1);
    addContentsUnder(view, prompts[0].after);
    const out = file();
    expect(out).toContain("## Table of contents\n\n<!-- simplesaurus:contents -->\n\n- [1 Introduction](#1-introduction)\n  - [1.1 Goals](#11-goals)\n- [2 Method](#2-method)\n\n## 1 Introduction");
    expect(out).toContain("See [Section 2](#2-method)");
    expect(renumberHeadings(out)).toBe(out);
    expect(contentsPrompts(view.state.doc)).toEqual([]);
    expect(root.querySelectorAll(".typed-fence")).toHaveLength(0);
  });
});
