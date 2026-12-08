// @vitest-environment jsdom
// Maths in the editor: drawn by KaTeX (loaded only for a document with
// maths), its source shown while the cursor is in it, blocks made by typing
// $$ and Enter, and TeX KaTeX can't read shown quietly as source.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { getMarkdown } from "@milkdown/kit/utils";
import { obsidianStringify } from "../src/obsidian";
import { insertMathBlock, maths } from "../src/maths";
import { katexReady, loadKatex } from "../src/maths-render";

async function open(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .config(obsidianStringify)
    .use(commonmark).use(gfm).use(maths)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, root, md: () => e.action(getMarkdown()) };
}

const settle = () => new Promise((r) => setTimeout(r, 0));
/** Until every formula has had its turn to be drawn (a few a frame). */
const allDrawn = (root: HTMLElement) => vi.waitFor(() => expect(root.querySelector(".math-pending")).toBeNull());

function key(view: EditorView, k: string) {
  const event = new KeyboardEvent("keydown", { key: k, bubbles: true });
  return view.someProp("handleKeyDown", (f) => f(view, event)) ?? false;
}

describe("KaTeX loads only for maths", () => {
  it("a document without maths, prices included, doesn't load it", async () => {
    await open("# Plain\n\nIt costs $5 and $10.\n");
    await settle();
    expect(katexReady()).toBe(false);
  });
});

describe("maths in the editor", () => {
  it("is drawn, named by its TeX for screen readers, its source hidden", async () => {
    const { root } = await open("Inline $x^2$ here.\n\n$$\n\\frac{a}{b}\n$$\n");
    await loadKatex();
    await settle();
    await allDrawn(root);
    const drawn = root.querySelector(".math-render[role=math]");
    expect(drawn?.getAttribute("aria-label")).toBe("x^2");
    expect(drawn?.querySelector(".katex[aria-hidden=true]")).not.toBeNull();
    // No MathML in the editor (maths-render.ts says why).
    expect(root.querySelector("math")).toBeNull();
    expect(root.querySelector(".math-hidden")?.textContent).toBe("$x^2$");
    expect(root.querySelector(".math-block-render .katex-display")).not.toBeNull();
  });

  it("is entered with Ctrl+Shift+M from either side, and started with it where there is none", async () => {
    const { view, root } = await open("Inline $x^2$ here. Plain words.\n");
    await loadKatex();
    await settle();
    const { editMaths } = await import("../src/maths");
    const at = (pos: number) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
    // Just after the formula ("Inline $x^2$|"), then just before it.
    for (const pos of [13, 8]) {
      at(pos);
      expect(root.querySelector(".math-render")).not.toBeNull();
      expect(editMaths(view.state, view.dispatch)).toBe(true);
      expect(root.querySelector(".math-source.math-editing")?.textContent).toBe("$x^2$");
      at(1);
    }
    // Nowhere near one: a pair of dollars, the cursor between them.
    at(26);
    expect(editMaths(view.state, view.dispatch)).toBe(true);
    expect(view.state.doc.textContent).toBe("Inline $x^2$ here. Plain $$words.");
    expect(view.state.selection.from).toBe(27);
    // Around a selection.
    view.dispatch(view.state.tr.delete(26, 28));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 26, 31)));
    editMaths(view.state, view.dispatch);
    expect(view.state.doc.textContent).toBe("Inline $x^2$ here. Plain $words$.");
  });

  it("shows its source while the cursor is in it, and is drawn again after", async () => {
    const { view, root } = await open("Inline $x^2$ here.\n");
    await loadKatex();
    await settle();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 10)));
    expect(root.querySelector(".math-render")).toBeNull();
    expect(root.querySelector(".math-source.math-editing")?.textContent).toBe("$x^2$");
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 1)));
    expect(root.querySelector(".math-render")).not.toBeNull();
  });

  it("stays drawn with the cursor beside it or a selection across it: only editing it shows its source", async () => {
    // "Inline $x^2$ here.": the formula is at 8..13 of the document.
    const { view, root } = await open("Inline $x^2$ here.\n");
    await loadKatex();
    await settle();
    const at = (from: number, to = from) => view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, to)));
    const drawn = () => root.querySelector(".math-render") !== null && root.querySelector(".math-source") === null;
    for (const [from, to] of [[8, 8], [13, 13], [3, 16], [8, 13], [1, 9]] as const) {
      at(from, to);
      expect(drawn(), `${from}..${to}`).toBe(true);
    }
    for (const [from, to] of [[9, 9], [12, 12], [9, 11]] as const) {
      at(from, to);
      expect(drawn(), `${from}..${to}`).toBe(false);
    }
    // → and ← beside it step over it; Backspace after it and Delete before it go in.
    const press = (key: string) => view.someProp("handleKeyDown", (f) => f(view, new KeyboardEvent("keydown", { key })));
    at(8);
    press("ArrowRight");
    expect(view.state.selection.from).toBe(13);
    press("ArrowLeft");
    expect(view.state.selection.from).toBe(8);
    press("Delete");
    expect([view.state.selection.from, drawn()]).toEqual([9, false]);
    at(13);
    press("Backspace");
    expect([view.state.selection.from, drawn()]).toEqual([12, false]);
    expect(view.state.doc.textContent).toBe("Inline $x^2$ here.");
  });

  it("a block shows its source while the cursor is in it", async () => {
    const { view, root } = await open("Text.\n\n$$\na^2\n$$\n");
    await loadKatex();
    expect(root.querySelector(".math-block.math-editing")).toBeNull();
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, 9)));
    expect(root.querySelector(".math-block.math-editing .math-block-source")?.textContent).toBe("a^2");
  });

  it("a block keeps its state when a paragraph goes in right after it", async () => {
    const { view, root } = await open("Text.\n\n$$\na^2\n$$\n");
    await loadKatex();
    await settle();
    expect(root.querySelector(".math-block.math-ready")).not.toBeNull();
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph.create()));
    expect(root.querySelector(".math-block.math-ready")).not.toBeNull();
  });

  it("TeX KaTeX can't read shows as source, marked, and nothing throws", async () => {
    const { root } = await open("Bad $\\frac{a$ here.\n\n$$\n\\begin{x}\n$$\n");
    await loadKatex();
    await settle();
    await allDrawn(root);
    const bad = root.querySelector<HTMLElement>(".math-render.math-error");
    expect(bad?.textContent).toBe("$\\frac{a$");
    expect(bad?.title).toMatch(/^Can't show this maths/);
    expect(root.querySelector(".math-block-render.math-error")).not.toBeNull();
  });

  it("$$ and Enter on a line of its own makes a block; Enter in it is a new line", async () => {
    const { view, md } = await open("Text.\n");
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph.create(null, view.state.schema.text("$$"))));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)));
    expect(key(view, "Enter")).toBe(true);
    expect(view.state.selection.$head.parent.type.name).toBe("math_block");
    view.dispatch(view.state.tr.insertText("a"));
    key(view, "Enter");
    view.dispatch(view.state.tr.insertText("b"));
    expect(md()).toBe("Text.\n\n$$\na\nb\n$$\n");
  });

  it("the slash menu's maths block goes in place of an empty paragraph", async () => {
    const { view, md } = await open("Text.\n\n");
    view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph.create()));
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.content.size - 1)));
    insertMathBlock(view);
    view.dispatch(view.state.tr.insertText("x"));
    expect(md()).toBe("Text.\n\n$$\nx\n$$\n");
  });
});
