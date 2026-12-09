// @vitest-environment jsdom
// The text for a save is made a block at a time and remembered
// (review/plugin.ts fileMarkdown). It must be, to the byte, the text
// writing the whole document out gives: for documents with what could
// tell the two apart (lists in a row, empty paragraphs, code after a
// list, hidden blocks, tables, quotes), and after edits, when most of it
// comes from what was remembered.
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import fc from "fast-check";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import type { EditorView } from "@milkdown/kit/prose/view";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown, fileMarkdownAhead, wholeFileMarkdown, blocksWritten } from "../src/review/plugin";
import { metaHide } from "../src/meta-blocks";
import { obsidianStringify } from "../src/obsidian";
import { forEditor } from "../src/format/meta";
import { references } from "../src/references";
import { maths } from "../src/maths";
import { sharpDoc } from "./gen/markdown";

async function editor(fileText: string): Promise<{ view: EditorView; ctx: Ctx; close: () => Promise<void> }> {
  const root = document.createElement("div");
  document.body.append(root);
  let ctx!: Ctx;
  const e = await Editor.make()
    .config((c) => { c.set(rootCtx, root); c.set(defaultValueCtx, forEditor(fileText)); ctx = c; })
    .config(obsidianStringify)
    .config((c) => c.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const })))
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(references).use(maths)
    .create();
  return { view: e.action((c) => c.get(editorViewCtx)), ctx, close: async () => { await e.destroy(); root.remove(); } };
}

const TRICKY = `# Title

A paragraph with $5 and $10, a [link](https://example.com) and \`code\`.

- a list
- of two

* another list straight after
* which must keep a bullet of its own

1. then a numbered one
2. with two

1) and another numbered one

    code after a list

\`\`\`js
let fenced = 1;

\`\`\`

> a quote
>
> - with a list in it

- [ ] a task
- [x] done

| a | b |
|---|---|
| 1 | 2 |

<!-- simplesaurus:layout a4 -->

Text with a footnote[^one] and a ==highlight==.

[^one]: The footnote.

+ plus at the start of a paragraph\\
and a hard break.

***

Last paragraph.
`;

/** Where the text `words` starts. */
const at = (view: EditorView, words: string) => {
  let found = -1;
  view.state.doc.descendants((n, pos) => void (found < 0 && n.isText && n.text!.includes(words) && (found = pos + n.text!.indexOf(words))));
  return found;
};
/** The top-level block holding `words`: where it starts and ends. */
const block = (view: EditorView, words: string) => {
  const $p = view.state.doc.resolve(at(view, words));
  return [$p.before(1), $p.after(1)] as const;
};

describe("the text for a save, a block at a time", () => {
  it("is compared with the whole while tests run (so every test that saves checks it)", () => {
    expect(import.meta.env.MODE).toBe("test");
  });

  it("is the whole document's text, for what could tell them apart", async () => {
    const { view, ctx } = await editor(TRICKY);
    expect(fileMarkdown(ctx, view.state.doc)).toBe(wholeFileMarkdown(ctx, view.state.doc));
    // And it is worth something: the lists in a row do take different bullets.
    expect(wholeFileMarkdown(ctx, view.state.doc)).toMatch(/^- of two\n\n\* another list/m);
  });

  it("stays so after edits that change what is beside what, with only the changed blocks written again", async () => {
    const { view, ctx } = await editor(TRICKY);
    const same = (why: string) => expect(fileMarkdown(ctx, view.state.doc), why).toBe(wholeFileMarkdown(ctx, view.state.doc));
    same("as opened");
    const edits: [string, () => void, number][] = [
      // (what, the edit, how many groups of blocks may be written again)
      ["a letter typed in a paragraph", () => view.dispatch(view.state.tr.insertText("x", at(view, "Last paragraph"))), 1],
      ["a letter typed in a list among lists", () => view.dispatch(view.state.tr.insertText("x", at(view, "another list"))), 1],
      ["the paragraph between two things deleted, so they meet", () => view.dispatch(view.state.tr.delete(...block(view, "A paragraph with"))), 0],
      ["a list deleted, so the lists either side meet", () => view.dispatch(view.state.tr.delete(...block(view, "another list"))), 1],
      ["an empty paragraph made in the middle", () => view.dispatch(view.state.tr.insert(block(view, "a quote")[0], view.state.schema.nodes.paragraph!.create())), 1],
      ["an empty paragraph at the very end", () => view.dispatch(view.state.tr.insert(view.state.doc.content.size, view.state.schema.nodes.paragraph!.create())), 1],
      ["the last block deleted", () => view.dispatch(view.state.tr.delete(...block(view, "Last paragraph"))), 0],
      ["a paragraph put between two lists", () => view.dispatch(view.state.tr.insert(block(view, "then a numbered")[0], view.state.schema.nodes.paragraph!.create(null, view.state.schema.text("Between.")))), 3],
    ];
    for (const [what, edit, most] of edits) {
      edit();
      const before = blocksWritten.count;
      same(what);
      expect(blocksWritten.count - before, `${what}: groups of blocks written again`).toBeLessThanOrEqual(most);
    }
  });

  it("holds for the long document, and a key typed in it writes one block", async () => {
    const guide = fs.readFileSync("perf/long-doc.md", "utf8");
    const { view, ctx } = await editor(guide);
    expect(fileMarkdown(ctx, view.state.doc)).toBe(wholeFileMarkdown(ctx, view.state.doc));
    view.dispatch(view.state.tr.insertText("x", Math.floor(view.state.doc.content.size / 2)));
    const before = blocksWritten.count;
    expect(fileMarkdown(ctx, view.state.doc)).toBe(wholeFileMarkdown(ctx, view.state.doc));
    expect(blocksWritten.count - before).toBe(1);
  }, 60000);

  it("written ahead in idle moments, the first save writes nothing out", async () => {
    const { view, ctx } = await editor(TRICKY);
    const stop = fileMarkdownAhead(ctx, view);
    await new Promise((r) => setTimeout(r, 1500));
    const before = blocksWritten.count;
    expect(before).toBeGreaterThan(5);
    expect(fileMarkdown(ctx, view.state.doc)).toBe(wholeFileMarkdown(ctx, view.state.doc));
    expect(blocksWritten.count).toBe(before);
    stop();
  });

  it("holds for a list in a quote, after the list it followed is taken out (found by the law below)", async () => {
    // The law's counterexample: with the first list gone, the quote's list
    // was written "- " a block at a time and "* " whole.
    const { view, ctx, close } = await editor("- *\n\n> * cache cache\n> [^redis]\n\n[^redis]: A source, <https://example.com/redis>\n");
    try {
      fileMarkdown(ctx, view.state.doc);
      view.dispatch(view.state.tr.delete(0, view.state.doc.child(0).nodeSize));
      expect(fileMarkdown(ctx, view.state.doc)).toBe(wholeFileMarkdown(ctx, view.state.doc));
    } finally {
      await close();
    }
  });

  it("holds for generated documents, as opened and with any one block taken out or doubled", async () => {
    await fc.assert(
      fc.asyncProperty(sharpDoc, fc.nat(), fc.boolean(), async (text, pick, double) => {
        const { view, ctx, close } = await editor(text);
        try {
          // (fileMarkdown throws here if it isn't the whole document's text.)
          fileMarkdown(ctx, view.state.doc);
          const i = pick % view.state.doc.childCount;
          let from = 0;
          for (let k = 0; k < i; k++) from += view.state.doc.child(k).nodeSize;
          const node = view.state.doc.child(i);
          // Taken out, its neighbours meet; doubled, it is beside itself.
          view.dispatch(double ? view.state.tr.insert(from, node) : view.state.doc.childCount > 1 ? view.state.tr.delete(from, from + node.nodeSize) : view.state.tr);
          expect(fileMarkdown(ctx, view.state.doc)).toBe(wholeFileMarkdown(ctx, view.state.doc));
        } finally {
          await close();
        }
      }),
      { numRuns: 60 },
    );
  }, 120000);
});
