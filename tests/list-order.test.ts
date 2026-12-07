// @vitest-environment jsdom
// Numbered lists' labels (list-order.ts) come out as Milkdown's own plugin
// makes them, after the same edits: it replaced that plugin so that a key
// costs the block typed in, not the document.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark, syncListOrderPlugin } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import type { EditorView } from "@milkdown/kit/prose/view";
import { listOrder } from "../src/list-order";

async function editor(text: string, ours: boolean): Promise<EditorView> {
  const root = document.createElement("div");
  document.body.append(root);
  const e = Editor.make().config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, text); }).use(commonmark).use(gfm);
  if (ours) {
    await e.remove([syncListOrderPlugin].flat());
    e.use(listOrder);
  }
  await e.create();
  await new Promise((r) => setTimeout(r, 20));
  return e.action((ctx) => ctx.get(editorViewCtx));
}

const DOC = `# Lists

Some words first.

1. one
2. two
   1. inner a
   2. inner b
3. three

- a bullet
- another

5. starts at five
6. six

> 1. quoted one
> 2. quoted two

The end.
`;

/** Every list item's label and kind, in order. */
const labels = (view: EditorView) => {
  const out: string[] = [];
  view.state.doc.descendants((n) => void (n.type.name === "list_item" && out.push(`${n.attrs.listType} ${n.attrs.label}`)));
  return out;
};

/** Where the text `words` starts. */
const at = (view: EditorView, words: string) => {
  let found = -1;
  view.state.doc.descendants((n, pos) => void (found < 0 && n.isText && n.text!.includes(words) && (found = pos + n.text!.indexOf(words))));
  return found;
};

const EDITS: [string, (v: EditorView) => void][] = [
  ["typing in a paragraph", (v) => v.dispatch(v.state.tr.insertText("x", at(v, "Some words")))],
  ["typing in an item", (v) => v.dispatch(v.state.tr.insertText("x", at(v, "two")))],
  ["an item deleted", (v) => {
    const $p = v.state.doc.resolve(at(v, "one"));
    v.dispatch(v.state.tr.delete($p.before($p.depth - 1), $p.after($p.depth - 1)));
  }],
  ["an item split in two", (v) => v.dispatch(v.state.tr.split(at(v, "three") + 2, 2))],
  ["an inner item deleted", (v) => {
    const $p = v.state.doc.resolve(at(v, "inner a"));
    v.dispatch(v.state.tr.delete($p.before($p.depth - 1), $p.after($p.depth - 1)));
  }],
  ["a quoted item split", (v) => v.dispatch(v.state.tr.split(at(v, "quoted one") + 3, 2))],
];

describe("numbered lists' labels", () => {
  it("are those Milkdown's plugin makes, as the document opens and after each edit", async () => {
    const [ours, theirs] = [await editor(DOC, true), await editor(DOC, false)];
    expect(labels(ours)).toEqual(labels(theirs));
    expect(labels(ours)).toContain("ordered 6.");
    for (const [name, edit] of EDITS) {
      edit(ours);
      edit(theirs);
      expect(labels(ours), name).toEqual(labels(theirs));
      expect(ours.state.doc.toJSON(), name).toEqual(theirs.state.doc.toJSON());
    }
  });
});
