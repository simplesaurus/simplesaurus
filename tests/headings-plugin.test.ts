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
import { goToHeading, headingAt, headingsNumbered, addContentsUnder, contentsPrompts, headingsPlugin, insertContents, numberPrompt, sectionsOf, setHeadingNumbers } from "../src/headings-plugin";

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

  it("what is remembered between changes follows the headings, and is each document's own", async () => {
    const one = await app(DOC);
    const two = await app(DOC.replace("## Method", "## Contents"));
    const labels = (v: typeof one.view) => sectionsOf(v.state.doc).map((s) => `${s.label} ${s.slug} ${s.level}`);
    const was = labels(one.view);
    one.view.dispatch(one.view.state.tr.insertText("More. ", one.view.state.doc.content.size - 1));
    expect(labels(one.view)).toEqual(was);
    expect(labels(two.view)).toEqual(["Introduction introduction 2", "Goals goals 3", "Contents contents 2"]);
    expect(contentsPrompts(two.view.state.doc)).toHaveLength(1);
    expect(contentsPrompts(one.view.state.doc)).toHaveLength(0);
    // A heading's words, then its level alone.
    one.view.dispatch(one.view.state.tr.insertText("New ", headingAt(one.view.state.doc, "#goals")! + 1));
    expect(labels(one.view)).toEqual(["Introduction introduction 2", "New Goals new-goals 3", "Method method 2"]);
    const at = headingAt(one.view.state.doc, "#new-goals")!;
    one.view.dispatch(one.view.state.tr.setNodeAttribute(at, "level", 2));
    expect(labels(one.view)).toEqual(["Introduction introduction 2", "New Goals new-goals 2", "Method method 2"]);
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

  it("a number typed on a heading is only a suggestion: underlined, and accepting numbers them all", async () => {
    const { view, root, file } = await app(DOC);
    let pos = 0;
    view.state.doc.forEach((n, p) => { if (n.textContent === "Introduction") pos = p; });
    view.dispatch(view.state.tr.insertText("1 ", pos + 1));
    expect(file()).toBe(DOC.replace("## Introduction", "## 1 Introduction"));
    expect(headingsNumbered(view.state.doc)).toBe(false);
    const p = numberPrompt(view.state.doc)!;
    expect(view.state.doc.textBetween(p.from, p.to)).toBe("1");
    expect(p.many).toBe(false);
    expect(root.querySelectorAll("h2 .typed-fence")).toHaveLength(1);
    setHeadingNumbers(view, true);
    expect(file()).toBe(renumberHeadings(DOC, true));
    expect(numberPrompt(view.state.doc)).toBeNull();
    expect(root.querySelectorAll(".typed-fence")).toHaveLength(0);
    // Numbered, a number deleted by hand is written back.
    view.state.doc.forEach((n, q) => { if (n.textContent === "2 Method") pos = q; });
    view.dispatch(view.state.tr.delete(pos + 1, pos + 3));
    expect(file()).toBe(renumberHeadings(DOC, true));
  });

  it("numbered, a new section renumbers; one added above the first joins in", async () => {
    const { view, file } = await app(DOC);
    const first = view.state.doc.child(1);
    expect(first.textContent).toBe("Introduction");
    let pos = 0;
    view.state.doc.forEach((n, p) => { if (n === first) pos = p; });
    setHeadingNumbers(view, true);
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
    expect(out).toContain("## Contents\n\n- [1 Introduction](#1-introduction)\n  - [1.1 Goals](#11-goals)\n- [2 Method](#2-method)\n\n## 1 Introduction");
    // Nothing marks it in the file: it is known by what it is.
    expect(out).not.toContain("simplesaurus:contents");
    expect(renumberHeadings(out)).toBe(out);
    // In a box, since it is made from the headings and not typed.
    expect(root.querySelectorAll("ul.contents-box")).toHaveLength(1);
    expect(root.querySelector("ul.contents-box")!.getAttribute("data-label")).toContain("made from the headings");
    const { schema } = view.state;
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, schema.nodes.heading.create({ level: 2 }, schema.text("Results"))));
    out = file();
    expect(out).toContain("- [3 Results](#3-results)\n\n## 1 Introduction");
    expect(renumberHeadings(out)).toBe(out);
    // Opened again, nothing changes.
    const again = await app(out);
    expect(again.file()).toBe(out);
  });

  it("an empty paragraph under the Contents heading (Enter at its end) doesn't part it from its list", async () => {
    const { view, root, file } = await app("# Paper\n\n## Contents\n\n- [Introduction](#introduction)\n\n## Introduction\n\nWords.\n");
    const { schema } = view.state;
    let list = 0;
    view.state.doc.forEach((n, p) => { if (n.type.name === "bullet_list") list = p; });
    view.dispatch(view.state.tr.insert(list, schema.nodes.paragraph!.create()));
    expect(root.querySelectorAll("ul.contents-box")).toHaveLength(1);
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, schema.nodes.heading!.create({ level: 2 }, schema.text("Results"))));
    const out = file();
    expect(out).toContain("- [Results](#results)");
    // Saved with the empty paragraph and opened again, it is still the list.
    const again = await app(out);
    expect(again.root.querySelectorAll("ul.contents-box")).toHaveLength(1);
    const s2 = again.view.state.schema;
    again.view.dispatch(again.view.state.tr.insert(again.view.state.doc.content.size, s2.nodes.heading!.create({ level: 2 }, s2.text("More"))));
    expect(again.file()).toContain("- [More](#more)");
    expect(renumberHeadings(out)).toBe(out);
  });

  it("a document saved before 0.2.1 keeps its contents list, and loses the line above it at the first change", async () => {
    const old = "# Paper\n\n## Contents\n\n<!-- simplesaurus:contents -->\n\n- [Introduction](#introduction)\n- [Method](#method)\n\n## Introduction\n\nText.\n\n## Method\n\nText.\n";
    const { view, root, file } = await app(old);
    expect(root.querySelectorAll("ul.contents-box")).toHaveLength(1);
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.heading!.create({ level: 2 }, view.state.schema.text("Results"))));
    const out = file();
    expect(out).not.toContain("simplesaurus:contents");
    expect(out).toContain("## Contents\n\n- [Introduction](#introduction)\n- [Method](#method)\n- [Results](#results)\n\n## Introduction");
    expect(root.querySelectorAll("ul.contents-box")).toHaveLength(1);
    expect(renumberHeadings(out)).toBe(out);
  });

  it("a contents list that isn't under a Contents heading keeps the line that says it is one", async () => {
    const { view, root, file } = await app("# Paper\n\nSome words first.\n\n<!-- simplesaurus:contents -->\n\n- [Introduction](#introduction)\n\n## Introduction\n\nText.\n");
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.heading!.create({ level: 2 }, view.state.schema.text("Results"))));
    const out = file();
    expect(out).toContain("Some words first.\n\n<!-- simplesaurus:contents -->\n\n- [Introduction](#introduction)\n- [Results](#results)\n\n## Introduction");
    expect(root.querySelectorAll("ul.contents-box")).toHaveLength(1);
    expect(renumberHeadings(out)).toBe(out);
  });

  it("typing in the contents list is refused; taking the whole list away is not", async () => {
    const { view, file } = await app("# Paper\n\n## Contents\n\n- [Introduction](#introduction)\n- [Method](#method)\n\n## Introduction\n\nText.\n\n## Method\n\nText.\n");
    const before = file();
    let list = { pos: 0, size: 0 };
    view.state.doc.forEach((n, p) => { if (n.type.name === "bullet_list") list = { pos: p, size: n.nodeSize }; });
    // A character at the end of the first item, and a new item after the last.
    view.dispatch(view.state.tr.insertText("x", list.pos + 3 + "Introduction".length));
    view.dispatch(view.state.tr.split(list.pos + list.size - 3, 2));
    expect(view.state.doc.textContent).not.toContain("Introductionx");
    expect(file()).toBe(before);
    view.dispatch(view.state.tr.delete(list.pos, list.pos + list.size));
    expect(file()).not.toContain("- [Introduction]");
    expect(file()).toContain("## Contents\n\n## Introduction");
  });

  it("a depth other than three levels is kept on its hidden line, and the list stays that deep", async () => {
    const { view, root, file } = await app("# Paper\n\n## Contents\n\n<!-- simplesaurus:contents 1 -->\n\n- [Introduction](#introduction)\n\n## Introduction\n\n### Goals\n\nText.\n");
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.heading!.create({ level: 2 }, view.state.schema.text("Method"))));
    expect(file()).toContain("<!-- simplesaurus:contents 1 -->\n\n- [Introduction](#introduction)\n- [Method](#method)\n\n## Introduction");
    expect(root.querySelectorAll(".simplesaurus-meta")).toHaveLength(1);
  });

  it("a list of links to the headings that isn't under a Contents heading is an ordinary list", async () => {
    const { root } = await app("# Paper\n\nSee:\n\n- [Introduction](#introduction)\n- [Method](#method)\n\n## Introduction\n\n## Method\n");
    expect(root.querySelectorAll("ul.contents-box")).toHaveLength(0);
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
    expect(out).toContain("## Table of contents\n\n- [1 Introduction](#1-introduction)\n  - [1.1 Goals](#11-goals)\n- [2 Method](#2-method)\n\n## 1 Introduction");
    expect(out).toContain("See [Section 2](#2-method)");
    expect(renumberHeadings(out)).toBe(out);
    expect(contentsPrompts(view.state.doc)).toEqual([]);
    expect(root.querySelectorAll(".typed-fence")).toHaveLength(0);
  });
});

describe("links to headings", () => {
  const WITH_LIST = `# Paper\n\n## Contents\n\n<!-- simplesaurus:contents -->\n\n## Introduction\n\nSee [Method](#method).\n\n### Goals\n\nText.\n\n## Method\n\nText.\n`;
  /** The heading the cursor is in. */
  const at = (view: Awaited<ReturnType<typeof app>>["view"]) => view.state.selection.$head.parent.textContent;

  it("finds the heading a link names, numbered or not, and none for a name no heading has", async () => {
    const { view } = await app(WITH_LIST);
    const doc = view.state.doc;
    expect(doc.nodeAt(headingAt(doc, "#method")!)?.textContent).toBe("Method");
    expect(doc.nodeAt(headingAt(doc, "#Goals")!)?.textContent).toBe("Goals");
    expect(headingAt(doc, "#nowhere")).toBeNull();
    expect(headingAt(doc, "https://example.com/#method")).toBeNull();
    setHeadingNumbers(view, true);
    const numbered = view.state.doc;
    const link = [...view.dom.querySelectorAll("li a")].find((a) => a.textContent?.includes("Method"))!;
    expect(numbered.nodeAt(headingAt(numbered, link.getAttribute("href")!)!)?.textContent).toMatch(/Method$/);
  });

  it("goes to the heading, with the cursor in it", async () => {
    const { view } = await app(WITH_LIST);
    expect(goToHeading(view, "#goals")).toBe(true);
    expect(at(view)).toBe("Goals");
    expect(goToHeading(view, "#nowhere")).toBe(false);
    expect(at(view)).toBe("Goals");
  });

  it("every link of the contents list leads to the heading it names", async () => {
    const { view } = await app(WITH_LIST);
    const links = [...view.dom.querySelectorAll("li a")];
    expect(links.map((a) => a.textContent)).toEqual(["Introduction", "Goals", "Method"]);
    for (const a of links) {
      expect(goToHeading(view, a.getAttribute("href")!), a.textContent!).toBe(true);
      expect(at(view)).toBe(a.textContent);
    }
  });
});
