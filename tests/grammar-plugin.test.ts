// @vitest-environment jsdom
// The grammar plugin's underlines in the editor, with a checker stood in
// for Harper (too slow to load here: harper.test.ts has the real one).
// After a change only the blocks that changed are checked and drawn again;
// what is on screen must be what checking the whole document would give.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("harper.js/binary", () => ({ binary: {} }));
const checked: string[] = [];
vi.mock("harper.js", () => {
  // "teh" and "Infomix" are misspelt, wherever they are.
  class Fake {
    async setup() {}
    async clearWords() {}
    async importWords() {}
    async lint(text: string) {
      checked.push(text);
      return [...text.matchAll(/\b(teh|Infomix)\b/g)].map((m) => ({
        span: () => ({ start: m.index, end: m.index + m[0].length }),
        lint_kind: () => "Spelling",
        message: () => "Did you mean to spell it this way?",
        suggestions: () => [],
      }));
    }
  }
  return { Dialect: { British: 0, American: 1, Australian: 2, Canadian: 3 }, LocalLinter: Fake, WorkerLinter: Fake };
});
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import type { EditorView } from "@milkdown/kit/prose/view";
import { grammar } from "../src/grammar";

async function editor(text: string): Promise<EditorView> {
  const root = document.createElement("div");
  document.body.append(root);
  const plugin = grammar(() => ({ enabled: true, dialect: "british", dictionary: [], packs: [] }), () => {});
  const e = await Editor.make().config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, text); }).use(commonmark).use(gfm).use(plugin).create();
  return e.action((ctx) => ctx.get(editorViewCtx));
}

/** Once the check that follows a change has run (it waits half a second). */
const settled = () => new Promise((r) => setTimeout(r, 750));

/** The words underlined, with the block each is in. */
const underlined = (view: EditorView) =>
  [...view.dom.querySelectorAll(".grammar-issue")].map((el) => `${el.textContent} in "${el.closest("p, h1, h2, li")!.textContent}"`);

/** Where the text `words` starts. */
const at = (view: EditorView, words: string) => {
  let found = -1;
  view.state.doc.descendants((n, pos) => void (found < 0 && n.isText && n.text!.includes(words) && (found = pos + n.text!.indexOf(words))));
  return found;
};

const DOC = `# A title with teh in it

First teh paragraph.

Second paragraph, with nothing wrong.

- an item with teh
- a clean item

Infomix starts this sentence.

Last one.
`;

describe("underlines after edits", () => {
  it("are what checking the whole document gives, with only the changed blocks checked", async () => {
    const view = await editor(DOC);
    await settled();
    const start = ['teh in "A title with teh in it"', 'teh in "First teh paragraph."', 'teh in "an item with teh"', 'Infomix in "Infomix starts this sentence."'];
    expect(underlined(view)).toEqual(start);

    // A mistake typed into a clean paragraph: that paragraph alone is checked.
    checked.length = 0;
    view.dispatch(view.state.tr.insertText(" teh", at(view, "Second paragraph") + "Second paragraph".length));
    await settled();
    expect(checked).toEqual(["Second paragraph teh, with nothing wrong."]);
    expect(underlined(view)).toEqual([...start.slice(0, 2), 'teh in "Second paragraph teh, with nothing wrong."', ...start.slice(2)]);

    // A mistake put right: its underline goes, the others stay.
    const first = at(view, "First teh");
    view.dispatch(view.state.tr.insertText("the", first + 6, first + 9));
    await settled();
    expect(underlined(view)).toEqual([start[0], 'teh in "Second paragraph teh, with nothing wrong."', ...start.slice(2)]);

    // Back to text seen before (as an undo does): nothing to check, and
    // the underline is back.
    checked.length = 0;
    const again = at(view, "First the");
    view.dispatch(view.state.tr.insertText("teh", again + 6, again + 9));
    await settled();
    expect(checked).toEqual([]);
    expect(underlined(view)).toEqual([...start.slice(0, 2), 'teh in "Second paragraph teh, with nothing wrong."', ...start.slice(2)]);
  }, 20000);

  it("a word the document uses as a name stops being a mistake everywhere, and is one again when it no longer does", async () => {
    const view = await editor(DOC);
    await settled();
    expect(underlined(view)).toContain('Infomix in "Infomix starts this sentence."');
    // Used in mid-sentence, in another paragraph: a name.
    const last = at(view, "Last one.");
    view.dispatch(view.state.tr.insertText("We use Infomix daily. ", last));
    await settled();
    expect(underlined(view).filter((u) => u.startsWith("Infomix"))).toEqual([]);
    const typed = at(view, "We use Infomix daily. ");
    view.dispatch(view.state.tr.delete(typed, typed + "We use Infomix daily. ".length));
    await settled();
    expect(underlined(view)).toContain('Infomix in "Infomix starts this sentence."');
    expect(underlined(view).filter((u) => u.startsWith("teh"))).toHaveLength(3);
  }, 20000);
});
