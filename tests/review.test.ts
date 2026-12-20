// @vitest-environment jsdom
// The editor's behaviour, compared in the inline form (review/file-form.ts writes the file form).
import { reviewIn } from "../src/review/file-form";
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { history, undoCommand } from "@milkdown/kit/plugin/history";
import { callCommand } from "@milkdown/kit/utils";
import { TextSelection } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { reviewSchema, collectItems, stripReview, enc, dec } from "../src/review/model";
import { reviewPlugin, fileMarkdown, setSuggesting, acceptItem, addNote, setNoteText, removeNote, resolveAll, suggestReplace } from "../src/review/plugin";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let ctxRef!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
      ctxRef = ctx;
    })
    .use(commonmark).use(gfm).use(history).use(reviewSchema).use(reviewPlugin())
    .create();
  await new Promise((r) => setTimeout(r)); // let the file markers convert
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => reviewIn(fileMarkdown(ctxRef, view.state.doc)).trim(), undo: () => e.action(callCommand(undoCommand.key)) };
}

function type(view: EditorView, text: string) {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    view.dispatch(view.state.tr.insertText(ch, from, to));
  }
}
const backspace = (view: EditorView) => {
  const { from } = view.state.selection;
  view.dispatch(view.state.tr.delete(from - 1, from));
};
/** Put the cursor just after the first occurrence of `needle`. */
function after(view: EditorView, needle: string) {
  let pos = -1;
  view.state.doc.descendants((n, p) => {
    if (pos < 0 && n.isText && n.text!.includes(needle)) pos = p + n.text!.indexOf(needle) + needle.length;
  });
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, pos)));
}
function select(view: EditorView, needle: string) {
  after(view, needle);
  const to = view.state.selection.from;
  view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, to - needle.length, to)));
}

const SAMPLE =
  "Valkey is <!--del-->probably <!--/del-->wire-compatible<!--add:  with **Redis** 7.2-->.\n\n" +
  "​<!--note: this section is too long-->This section repeats.<!--/note--> More text.";

describe("file format", () => {
  it("loads markers into marks and writes them back unchanged", async () => {
    const { view, file } = await editor(SAMPLE);
    const items = collectItems(view.state.doc);
    expect(items.map((i) => i.kind)).toEqual(["suggestion", "suggestion", "note"]);
    expect(items[1]).toMatchObject({ added: " with Redis 7.2" });
    expect(items[2]).toMatchObject({ text: "this section is too long", quote: "This section repeats." });
    expect(file()).toBe(SAMPLE);
  });

  it("other viewers see the original: additions hidden, deletions kept", () => {
    expect(stripReview(SAMPLE)).toBe("Valkey is probably wire-compatible.\n\nThis section repeats. More text.");
  });

  it("reads a hand-written marker at the start of a line", async () => {
    const { view } = await editor("<!--note: hi-->Start of line<!--/note--> rest");
    expect(collectItems(view.state.doc)).toMatchObject([{ kind: "note", text: "hi", quote: "Start of line" }]);
  });

  it("escapes -- so GitHub still treats it as a comment, and restores it", () => {
    const s = "a -- b --> c-";
    expect(enc(s)).not.toContain("--");
    expect(enc(s).endsWith("-")).toBe(false);
    expect(dec(enc(s))).toBe(s);
    expect(dec(enc("&#45; literal"))).toBe("&#45; literal");
  });
});

describe("suggesting mode", () => {
  it("typing becomes an addition", async () => {
    const { view, file } = await editor("Hello world.");
    setSuggesting(view, true);
    after(view, "Hello");
    type(view, " there");
    expect(file()).toBe("Hello<!--add:  there--> world.");
  });

  it("backspace strikes text out instead of deleting it, and moves left", async () => {
    const { view, file } = await editor("Hello world.");
    setSuggesting(view, true);
    after(view, "world");
    for (let i = 0; i < 5; i++) backspace(view);
    expect(file()).toBe("Hello <!--del-->world<!--/del-->.");
    expect(view.state.selection.from).toBe(7); // before the struck-out word
  });

  it("replacing a selection is a deletion followed by an addition", async () => {
    const { view, file } = await editor("Hello world.");
    setSuggesting(view, true);
    select(view, "world");
    type(view, "Simplesaurus");
    expect(file()).toBe("Hello <!--del-->world<!--/del--><!--add: Simplesaurus-->.");
    expect(collectItems(view.state.doc)).toMatchObject([{ kind: "suggestion", deleted: "world", added: "Simplesaurus" }]);
  });

  it("deleting your own suggested text really deletes it", async () => {
    const { view, file } = await editor("Hi.");
    setSuggesting(view, true);
    after(view, "Hi");
    type(view, "ya");
    backspace(view);
    expect(file()).toBe("Hi<!--add: y-->.");
  });

  it("undo removes the suggestion in one step", async () => {
    const { view, file, undo } = await editor("Hello world.");
    setSuggesting(view, true);
    select(view, "world");
    type(view, "X");
    undo();
    expect(file()).toBe("Hello world.");
  });

  it("editing mode is untouched", async () => {
    const { view, file } = await editor("Hello world.");
    after(view, "Hello");
    type(view, "!");
    expect(file()).toBe("Hello! world.");
  });
});

describe("accept and reject", () => {
  it("accepting a replace applies it; rejecting restores the original", async () => {
    const a = await editor(SAMPLE);
    const items = collectItems(a.view.state.doc);
    acceptItem(a.view, items[1]);
    acceptItem(a.view, collectItems(a.view.state.doc)[0]);
    expect(stripReview(a.file())).toBe("Valkey is wire-compatible with **Redis** 7.2.\n\nThis section repeats. More text.");

    const b = await editor(SAMPLE);
    resolveAll(b.view, false);
    expect(b.file()).toBe("Valkey is probably wire-compatible.\n\n​<!--note: this section is too long-->This section repeats.<!--/note--> More text.");
  });
});

describe("notes", () => {
  it("adds a note on the word at the cursor, edits and resolves it", async () => {
    const { view, file } = await editor("Spike results are in.");
    after(view, "resul");
    expect(addNote(view)).toBe(true);
    const id = (collectItems(view.state.doc)[0] as { id: string }).id;
    setNoteText(view, id, "cite the -- benchmark");
    expect(file()).toBe("Spike <!--note: cite the -&#45; benchmark-->results<!--/note--> are in.");
    removeNote(view, id);
    expect(file()).toBe("Spike results are in.");
  });

  it("adding a note on text that already has one opens that note instead of overwriting it", async () => {
    const { view, file } = await editor("<!--note: first-->Spike results<!--/note--> are in.");
    after(view, "Spike res");
    expect(addNote(view)).toBe("existing");
    expect(file()).toBe("\u200b<!--note: first-->Spike results<!--/note--> are in.");
  });
});

describe("narrative citations", () => {
  it("round-trips the per-citation form and leaves parenthetical citations bare", async () => {
    const md = "Fast[^r]<!--cite: narrative--> and also[^r].\n\n[^r]: Lovelace, A. (2024). Notes.";
    const { view, file } = await editor(md);
    const marks: string[][] = [];
    view.state.doc.descendants((n) => {
      if (n.type.name === "footnote_reference") marks.push(n.marks.map((m) => m.type.name));
    });
    expect(marks).toEqual([["cite_narrative"], []]);
    expect(file()).toBe(md);
    expect(stripReview(md)).not.toContain("<!--");
  });
});

describe("suggesting from the right-click menu, in editing mode", () => {
  it("records only the words that changed", async () => {
    const { view, file } = await editor("The cache is fast and cheap.");
    select(view, "cache is fast and cheap");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "cache is quick and cheap");
    expect(file()).toBe("The cache is <!--del-->fast<!--/del--><!--add: quick--> and cheap.");
  });

  it("an empty replacement suggests deleting", async () => {
    const { view, file } = await editor("Keep this, drop this.");
    select(view, " drop this");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "");
    expect(file()).toBe("Keep this,<!--del--> drop this<!--/del-->.");
  });
});

describe("deleting a bullet point", () => {
  const items = (view: EditorView) => {
    let n = 0;
    view.state.doc.descendants((node) => {
      if (node.type.name === "list_item") n++;
    });
    return n;
  };

  it("accepting a deletion of all of a bullet's words deletes the bullet", async () => {
    const { view, file } = await editor("Todo:\n\n- one\n- two\n- three");
    select(view, "two");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "");
    acceptItem(view, collectItems(view.state.doc)[0]!);
    expect(items(view)).toBe(2);
    expect(stripReview(file())).not.toContain("two");
  });

  it("and of its only bullet deletes the list", async () => {
    const { view } = await editor("Todo:\n\n- one\n\nAfter.");
    select(view, "one");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "");
    acceptItem(view, collectItems(view.state.doc)[0]!);
    expect(items(view)).toBe(0);
  });

  it.each([["an image", "![A cat](cat.png)", "cat.png"], ["a citation", "[^a]", "[^a]"]])("but a bullet that still holds %s stays, with it", async (_what, held, kept) => {
    const { view, file } = await editor(`Todo:\n\n- one\n- two ${held}\n- three\n\n[^a]: Smith, J. (2024). *Zeta*.`);
    select(view, "two");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "");
    acceptItem(view, collectItems(view.state.doc)[0]!);
    expect(items(view)).toBe(3);
    expect(stripReview(file()).split("[^a]:")[0]).toContain(kept);
  });

  it("but a bullet with words left stays", async () => {
    const { view } = await editor("Todo:\n\n- one two\n- three");
    select(view, " two");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "");
    acceptItem(view, collectItems(view.state.doc)[0]!);
    expect(items(view)).toBe(2);
  });
});

describe("word at the cursor", () => {
  it("doesn't run into struck-out text", async () => {
    const { view, file } = await editor("for the <!--del-->masking<!--/del-->job queue");
    after(view, "jo");
    expect(addNote(view)).toBe(true);
    expect(file()).toContain("<!--del-->masking<!--/del--><!--note: -->job<!--/note-->");
  });

  it("suggesting a change to your own suggested text edits it directly", async () => {
    const { view, file } = await editor("A <!--add: quick-->fox.");
    select(view, "quick");
    const { from, to } = view.state.selection;
    suggestReplace(view, from, to, "slow");
    expect(file()).toBe("A <!--add: slow-->fox.");
  });
});

describe("typing next to a suggestion", () => {
  it("in Editing mode, continuing after an addition is ordinary text", async () => {
    const { view, file } = await editor("Valkey is fast<!--add:  and cheap-->");
    after(view, "and cheap");
    type(view, ". Next sentence.");
    expect(file()).toBe("Valkey is fast<!--add:  and cheap-->. Next sentence.");
  });

  it("in Suggesting mode, continuing after an addition is still suggested", async () => {
    const { view, file } = await editor("Valkey is fast<!--add:  and cheap-->");
    setSuggesting(view, true);
    after(view, "and cheap");
    type(view, "!");
    expect(file()).toBe("Valkey is fast<!--add:  and cheap!-->");
  });
});
