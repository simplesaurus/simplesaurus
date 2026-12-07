// @vitest-environment jsdom
// Numbered tables, equations and theorems in the editor: opened and saved
// as the app does, with the same result as the command's save.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { figurePlugin } from "../src/figure-plugin";
import { addTableCaption, insertTheorem, numberEquation, numberedOf, numberedPlugin, referToNumbered } from "../src/numbered-plugin";
import { TextSelection } from "@milkdown/kit/prose/state";
import { metaHide } from "../src/meta-blocks";
import { maths } from "../src/maths";
import { obsidianStringify } from "../src/obsidian";
import { forEditor, metaToEnd } from "../src/format/meta";
import { renumberNumbered } from "../src/numbered";

// (jsdom lays nothing out: scrolling the cursor into view asks for these.)
const rect = { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0, x: 0, y: 0, toJSON: () => ({}) };
Range.prototype.getClientRects = () => [rect] as never;
Range.prototype.getBoundingClientRect = () => rect as never;
Element.prototype.getClientRects = () => [rect] as never;

async function app(fileText: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, forEditor(fileText)); c = ctx; })
    .config(obsidianStringify)
    .use(commonmark).use(gfm).use(maths).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(figurePlugin).use(numberedPlugin)
    .create();
  await new Promise((r) => setTimeout(r, 20));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, root, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

const RAW = `# Paper

See [[tbl:tbl-latency-cache-size]], [[eq:eq-equation]] and [[thm:thm-pythagoras]].

*Table 9.* Latency by cache size.

| Size | p50 |
| ---- | --- |
| 1    | 2   |

$$
E = mc^2 \\tag{7}
$$

**Lemma 4.** Every bounded sequence has a convergent subsequence.

**Theorem 3 (Pythagoras).** In a right triangle, $a^2 + b^2 = c^2$.
`;
/** As the command saves it. */
const SAVED = renumberNumbered(metaToEnd(RAW));

describe("numbered things in the editor", () => {
  it("a saved file opens and saves unchanged, with references as marks", async () => {
    const { view, root, file } = await app(SAVED);
    expect(numberedOf(view.state.doc).map((x) => `${x.word} ${x.number} ${x.id}`)).toEqual(["Table 1 tbl-latency-cache-size", "Equation 1 eq-equation", "Lemma 1 thm-every-bounded-sequence", "Theorem 1 thm-pythagoras"]);
    expect([...root.querySelectorAll(".figure-ref")].map((r) => r.textContent)).toEqual(["Table 1", "Equation 1", "Theorem 1"]);
    expect(root.querySelectorAll(".table-caption")).toHaveLength(1);
    expect(root.querySelectorAll(".theorem-block")).toHaveLength(2);
    expect(file()).toBe(SAVED);
  });

  it("labels typed elsewhere get their lines and numbers on opening, as the command gives them", async () => {
    const { file } = await app(RAW.replace(/See .*\n\n/, ""));
    expect(file()).toBe(renumberNumbered(metaToEnd(RAW.replace(/See .*\n\n/, ""))));
  });

  it("renumbers labels and references when one is removed, and its line goes", async () => {
    const { view, file } = await app(SAVED + "\n");
    const lemma = numberedOf(view.state.doc).find((x) => x.word === "Lemma")!;
    view.dispatch(view.state.tr.delete(lemma.pos, lemma.pos + view.state.doc.nodeAt(lemma.pos)!.nodeSize));
    expect(file()).not.toContain("thm-every-bounded-sequence");
    expect(file()).toContain("**Theorem 1 (Pythagoras).**");
    // A second theorem, typed above the first: it takes number 1.
    const thm = numberedOf(view.state.doc).find((x) => x.word === "Theorem")!;
    const { schema } = view.state;
    const para = schema.nodes.paragraph.create(null, [schema.text("Theorem 1.", [schema.marks.strong.create()]), schema.text(" A new one.")]);
    view.dispatch(view.state.tr.insert(thm.pos, para));
    const out = file();
    expect(out).toContain("**Theorem 1.** A new one.");
    expect(out).toContain("**Theorem 2 (Pythagoras).**");
    expect(out).toContain("[Theorem 2](#thm-pythagoras)");
    expect(out).toMatch(/simplesaurus:theorem thm-new-one [0-9a-f]{8}/);
  });

  it("keeps a line tied while its words are typed", async () => {
    const { view, file } = await app(SAVED);
    const table = numberedOf(view.state.doc).find((x) => x.kind === "table")!;
    const end = table.pos + view.state.doc.nodeAt(table.pos)!.nodeSize - 1;
    view.dispatch(view.state.tr.insertText(" Measured in May.", end));
    const out = file();
    expect(out).toContain("*Table 1.* Latency by cache size. Measured in May.");
    expect(out).toContain("[Table 1](#tbl-latency-cache-size)");
    expect(out.match(/simplesaurus:table/g)).toHaveLength(1);
    // What the command would write for the same text: the same key.
    expect(renumberNumbered(metaToEnd(out))).toBe(out);
  });

  it("an equation's number is kept in its TeX, and a reference to one deleted reads ?", async () => {
    const { view, file } = await app(SAVED);
    const eq = numberedOf(view.state.doc).find((x) => x.kind === "equation")!;
    view.dispatch(view.state.tr.delete(eq.pos, eq.pos + view.state.doc.nodeAt(eq.pos)!.nodeSize));
    expect(file()).toContain("[Equation ?](#eq-equation)");
    expect(file()).not.toContain("simplesaurus:equation");
  });

  it("figures' references are left to the figure plugin, and the other way", async () => {
    const md = SAVED.replace("See ", "As [Figure ?](#fig-none) shows. See ");
    const { file } = await app(md);
    expect(file()).toContain("As [Figure ?](#fig-none) shows. See [Table 1](#tbl-latency-cache-size)");
  });

  it("the menu's commands: a caption for a table, a number for an equation, a theorem, a reference", async () => {
    const { view, file } = await app("# T\n\nIntro.\n\n| A    | B   |\n| ---- | --- |\n| 1    | 2   |\n\n$$\nx = 1\n$$\n\nEnd.\n");
    const put = (name: string, inside = 1) => {
      let pos = 0;
      view.state.doc.forEach((n, p) => { if (n.type.name === name) pos = p; });
      view.dispatch(view.state.tr.setSelection(TextSelection.near(view.state.doc.resolve(pos + inside))));
    };
    put("table", 3);
    addTableCaption(view);
    expect(view.state.doc.textBetween(view.state.selection.from, view.state.selection.to)).toBe("Caption");
    view.dispatch(view.state.tr.insertText("Sizes"));
    put("math_block");
    numberEquation(view);
    numberEquation(view);
    put("paragraph");
    insertTheorem(view, "Lemma");
    view.dispatch(view.state.tr.insertText("It holds."));
    insertTheorem(view, "Proof");
    const items = numberedOf(view.state.doc);
    expect(items.map((x) => `${x.word} ${x.number}`)).toEqual(["Table 1", "Equation 1", "Lemma 1"]);
    referToNumbered(view, items[2]);
    const out = file();
    expect(out).toContain("*Table 1.* Sizes\n\n| A");
    expect(out).toContain("x = 1 \\tag{1}");
    expect(out).toContain("**Lemma 1.** It holds.");
    // (Each was named from its words once the cursor had left it.)
    expect(out).toContain("*Proof.* [Lemma 1](#thm-holds) ∎");
    expect(out).toContain("simplesaurus:table tbl-sizes ");
    expect(out.match(/simplesaurus:(table|equation|theorem)/g)).toHaveLength(3);
    expect(renumberNumbered(metaToEnd(out))).toBe(out);
  });
});

// A long document opens in pieces (open-in-pieces.ts): its start and its
// end first, the middle after. Until it is all in, the lines of what
// hasn't arrived must be left alone.
import { splitForOpening } from "../src/format/opening";
import { addPiece, putIn, partlyOpen, setPartlyOpen } from "../src/open-in-pieces";
import { docFromFile } from "../src/review/plugin";
import { numberedOpened } from "../src/numbered-plugin";

describe("a long document with numbered things, opened in pieces", () => {
  it("keeps the hidden lines of what hasn't arrived yet, and ends as the whole file would", async () => {
    const filler = (n: number) => Array.from({ length: n }, (_, i) => `Paragraph ${i} of some words that go on for a while, to make the document long. `.repeat(6)).join("\n\n");
    // (A chart at the start, as the document this was found in had: its
    // being there has the whole-file tidying run on the start alone.)
    const md = metaToEnd(["# Long", "```bar\nA │████ 4\nB │██ 2\n```", filler(30), "## Later", "$$\na = b \\tag{1}\n$$", "More.", filler(30), "$$\nc = d \\tag{2}\n$$", "## End", filler(10), "A claim.[^s]", "[^s]: A source."].join("\n\n") + "\n");
    expect((md.match(/simplesaurus:equation/g) ?? []).length).toBe(2);
    const o = splitForOpening(forEditor(md));
    expect(o.rest.length).toBeGreaterThan(1);
    expect(o.head).not.toContain("a = b");
    const root = document.createElement("div");
    document.body.append(root);
    let c!: Ctx;
    setPartlyOpen(true);
    const e = await Editor.make()
      .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, o.head); c = ctx; })
      .config(obsidianStringify)
      .use(commonmark).use(gfm).use(maths).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(figurePlugin).use(numberedPlugin)
      .create();
    await new Promise((r) => setTimeout(r, 20));
    const view = e.action((ctx) => ctx.get(editorViewCtx));
    // The start is in, with every hidden line of the end: none taken for
    // a deleted equation's because its equation isn't in yet.
    const hidden = () => { let n = 0; view.state.doc.forEach((b) => { if (b.textContent === "" && JSON.stringify(b.toJSON()).includes("simplesaurus:equation")) n++; }); return n; };
    expect(hidden()).toBe(2);
    const tailNodes = docFromFile(c, o.tail).childCount;
    for (const piece of o.rest) putIn(view, addPiece(c, view.state.tr, piece, o.tail, tailNodes));
    setPartlyOpen(false);
    numberedOpened(view);
    expect(partlyOpen()).toBe(false);
    const out = metaToEnd(fileMarkdown(c, view.state.doc));
    expect((out.match(/simplesaurus:equation/g) ?? []).length).toBe(2);
    expect(metaToEnd(out)).toBe(out);
    // The same lines, with the same ids, as the file had.
    const lines = (t: string) => t.match(/<!-- simplesaurus:equation [^>]*-->/g);
    expect(lines(out)).toEqual(lines(md));
  });
});
