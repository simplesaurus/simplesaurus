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
import { numberedOf, numberedPlugin } from "../src/numbered-plugin";
import { metaHide } from "../src/meta-blocks";
import { maths } from "../src/maths";
import { obsidianStringify } from "../src/obsidian";
import { forEditor, metaToEnd } from "../src/format/meta";
import { renumberNumbered } from "../src/numbered";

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
});
