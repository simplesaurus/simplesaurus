// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin } from "../src/review/plugin";
import { countWords, wordsIn } from "../src/word-count";

async function doc(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin())
    .create();
  await new Promise((r) => setTimeout(r));
  return e.action((ctx) => ctx.get(editorViewCtx));
}

const ESSAY = [
  "# Data masking",
  "",
  "Masking cuts breach costs by forty percent [^ibm].",
  "",
  "It's a well-known practice.",
  "",
  "```text",
  "┌──────┐",
  "│ Box  │",
  "└──────┘",
  "```",
  "",
  "[^ibm]: IBM (2024). *Cost of a Data Breach Report*. <https://ibm.com/reports/data-breach> (accessed 1 Nov 2026)",
  "",
  "<!-- simplesaurus:layout a4 -->",
  "",
].join("\n");

describe("word count", () => {
  it("after an edit counts what a document opened with that text has", async () => {
    const view = await doc(ESSAY);
    const was = countWords(view.state.doc, "apa");
    let at = 0;
    view.state.doc.descendants((n, pos) => void (n.isText && n.text!.includes("well-known") && (at = pos)));
    view.dispatch(view.state.tr.insertText("Three more words. ", at));
    const now = countWords(view.state.doc, "apa");
    expect(now).toEqual({ ...was, text: was.text + 3 });
    expect(now).toEqual(countWords((await doc(ESSAY.replace("It's a", "Three more words. It's a"))).state.doc, "apa"));
    // A part of it is counted on its own, whatever is remembered.
    expect(countWords(view.state.doc, "apa", { from: at, to: at + 10 }).text).toBe(2);
    expect(countWords(view.state.doc, "apa")).toEqual(now);
  });

  it("counts words as a person would", () => {
    expect(wordsIn("It's a well-known practice, e.g. here.")).toBe(6);
    expect(wordsIn("┌──┐ │ → 42")).toBe(1);
  });

  it("keeps the text, the in-text citations and the reference list apart", async () => {
    const view = await doc(ESSAY);
    const apa = countWords(view.state.doc, "apa");
    // Heading 2 + 7 + 4, and the diagram's one label; not the hidden block.
    expect(apa.text).toBe(2 + 7 + 4 + 1);
    // "(IBM, 2024)"
    expect(apa.citations).toBe(2);
    // IBM 2024 Cost of a Data Breach Report <address> accessed 1 Nov 2026
    expect(apa.references).toBeGreaterThan(10);
    // Numbered styles put a number in the text, not words.
    expect(countWords(view.state.doc, "numbers").citations).toBe(0);
  });

  it("leaves out suggested deletions and counts a selection", async () => {
    const view = await doc("One two <!--del-->three four<!--/del--> five.\n");
    expect(countWords(view.state.doc, "apa").text).toBe(3);
    let from = 0;
    view.state.doc.descendants((n, pos) => {
      if (n.isText && n.text!.startsWith("One")) from = pos;
    });
    expect(countWords(view.state.doc, "apa", { from, to: from + "One two".length }).text).toBe(2);
  });
});
