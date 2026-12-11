// @vitest-environment jsdom
// Notes and suggestions inside code blocks: kept as marks on the code,
// written to the file as quotes after the block, with the code as it was.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { reviewIn, reviewOut } from "../src/review/file-form";
import { WJ } from "../src/review/format";
import { reviewSchema, collectItems, stripReview } from "../src/review/model";
import { reviewPlugin, docFromFile, fileMarkdown, setSuggesting, acceptItem, rejectItem, addNote, setNoteText, suggestReplace } from "../src/review/plugin";

async function editor(file: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let ctx!: Ctx;
  const e = await Editor.make()
    .config((c) => {
      c.set(rootCtx, root);
      c.set(defaultValueCtx, reviewIn(file));
      ctx = c;
    })
    .use(commonmark).use(gfm).use(history).use(reviewSchema).use(reviewPlugin())
    .create();
  await new Promise((r) => setTimeout(r));
  const view = e.action((c) => c.get(editorViewCtx));
  return { view, ctx, file: () => fileMarkdown(ctx, view.state.doc).trim() };
}

/** Select the first `needle` in the document. */
function select(view: EditorView, needle: string) {
  let pos = -1;
  view.state.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text!.includes(needle)) pos = p + n.text!.indexOf(needle);
  });
  if (pos < 0) throw new Error(`no ${needle}`);
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos, pos + needle.length)));
}

const CODE = "Before.\n\n```js\nconst total = price * count;\nreturn total;\n```\n\nAfter.";

describe("a note in a code block", () => {
  it("is on the code, and in the file is a quote after the block", async () => {
    const { view, file } = await editor(CODE);
    select(view, "price * count");
    expect(addNote(view)).toBe(true);
    const note = collectItems(view.state.doc)[0]!;
    expect(note).toMatchObject({ kind: "note", quote: "price * count" });
    setNoteText(view, (note as { id: string }).id, "Tax?");
    expect(file()).toBe("Before.\n\n```js\nconst total = price * count;\nreturn total;\n```\n\n> **Note on “price * count”:** Tax?\n\nAfter.");
  });

  it("comes back on the same code when the file is opened", async () => {
    const { view, file } = await editor(CODE.replace("\n\nAfter.", "\n\n> **Note on “price * count”:** Tax?\n\nAfter."));
    expect(collectItems(view.state.doc)).toMatchObject([{ kind: "note", quote: "price * count", text: "Tax?" }]);
    expect(view.state.doc.child(1).textContent).toBe("const total = price * count;\nreturn total;");
    expect(file()).toContain("```\n\n> **Note on “price * count”:** Tax?");
  });
});

describe("a suggestion in a code block", () => {
  it("leaves the code in the file as it was, with the change in words after it", async () => {
    const { view, file } = await editor(CODE);
    select(view, "price * count");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "price * count * tax");
    expect(file()).toContain("const total = price * count;\nreturn total;\n```\n\n> **Suggested edit:**");
    expect(stripReview(file())).toBe(CODE);
    const again = await editor(file());
    expect(collectItems(again.view.state.doc)).toMatchObject([{ kind: "suggestion", added: " * tax", deleted: "" }]);
  });

  it("accepted changes the code; rejected leaves it", async () => {
    for (const accept of [true, false]) {
      const { view, file } = await editor(CODE);
      select(view, "count");
      const { from, to } = view.state.selection;
      suggestReplace(view, from, to, "quantity");
      (accept ? acceptItem : rejectItem)(view, collectItems(view.state.doc)[0]!);
      expect(file()).toBe(accept ? CODE.replace("count", "quantity") : CODE);
    }
  });

  it("is made by typing and deleting in Suggesting mode", async () => {
    const { view, file } = await editor(CODE);
    setSuggesting(view, true);
    select(view, "return total;");
    const { from, to } = view.state.selection;
    view.dispatch(view.state.tr.insertText("return 0;", from, to));
    expect(collectItems(view.state.doc)).toMatchObject([{ kind: "suggestion", deleted: "return total;", added: "return 0;" }]);
    expect(stripReview(file())).toBe(CODE);
  });

  it("can add lines", async () => {
    const { view, file } = await editor(CODE);
    select(view, "return total;");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "log(total);\n  return total;");
    const written = file();
    expect(stripReview(written)).toBe(CODE);
    const again = await editor(written);
    acceptItem(again.view, collectItems(again.view.state.doc)[0]!);
    expect(again.file()).toBe(CODE.replace("return total;", "log(total);\n  return total;"));
  });
});

describe("code that looks like a marker", () => {
  const SAMPLE = "The format:\n\n```html\nfast <!--del-->and cheap<!--/del--><!--add: but dear-->\n<!--note: why-->here<!--/note-->\n```";
  it("is code: no suggestion, and the file is unchanged", async () => {
    const { view, file } = await editor(SAMPLE);
    expect(collectItems(view.state.doc)).toEqual([]);
    expect(file()).toBe(SAMPLE);
    expect(reviewOut(SAMPLE)).toBe(SAMPLE);
  });
  it("still takes a note of its own", async () => {
    const { view, file, ctx } = await editor(SAMPLE);
    select(view, "fast");
    addNote(view);
    setNoteText(view, (collectItems(view.state.doc)[0] as { id: string }).id, "Slow, in fact");
    expect(file()).toBe(`${SAMPLE}\n\n> **Note on “fast”:** Slow, in fact`);
    // The inline form marks ours with U+2060, and reads back the same.
    const inline = reviewIn(file());
    expect(inline).toContain(`${WJ}<!--note: Slow, in fact-->fast${WJ}<!--/note--> <!--del-->and cheap`);
    expect(collectItems(docFromFile(ctx, file()))).toMatchObject([{ kind: "note", quote: "fast" }]);
  });
});
