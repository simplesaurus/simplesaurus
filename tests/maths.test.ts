// @vitest-environment jsdom
// Maths as Obsidian and Pandoc write it: `$…$` inline and `$$` blocks come
// back byte for byte, prices stay text (Pandoc's dollar rule), and `\$`
// stays escaped. The editor is set up as the app sets it up (app.ts), as in
// obsidian.test.ts.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import * as Y from "yjs";
import { forEditor, metaToEnd } from "../src/format/meta";
import { reviewSchema } from "../src/review/model";
import { fileMarkdown, reviewPlugin } from "../src/review/plugin";
import { metaHide } from "../src/meta-blocks";
import { obsidianStringify } from "../src/obsidian";
import { maths } from "../src/maths";
import { mathSpans } from "../src/format/maths";
import { countWords } from "../src/word-count";
import { checkable, checkableBlocks } from "../src/grammar";
import { findAll } from "../src/find-replace";

async function open(file: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, forEditor(file));
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const }));
      c = ctx;
    })
    .config(obsidianStringify)
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(maths)
    .create();
  await new Promise((r) => setTimeout(r));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, ctx: c, root, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

/** Opened and saved, twice: the file comes back unchanged. */
async function roundTrip(file: string) {
  const once = (await open(file)).file();
  expect(once).toBe(file);
  expect((await open(once)).file()).toBe(file);
}

describe("the dollar rule (Pandoc's)", () => {
  const tex = (s: string) => mathSpans(s).map((m) => m.tex);
  it("prices are not maths", () => {
    for (const s of ["It costs $5 and $10.", "$5–$10", "$5-$10", "USD$20 and USD$30", "costs $ 5 and $ 10", "a $x $ b", "$20,000 or $30,000"]) expect(tex(s), s).toEqual([]);
  });
  it("maths is", () => {
    expect(tex("$x$")).toEqual(["x"]);
    expect(tex("cost $5$ today")).toEqual(["5"]);
    expect(tex("a $a b$ c and $y$.")).toEqual(["a b", "y"]);
    expect(tex("$$E = mc^2$$")).toEqual(["E = mc^2"]);
    expect(mathSpans("$$ x $$")[0].display).toBe(true);
  });
  it("a closing dollar followed by a digit doesn't close; a later one can", () => {
    expect(tex("$a$1 and b$")).toEqual(["a$1 and b"]);
  });
  it("inside maths, \\$ is TeX's dollar sign", () => expect(tex("$a\\$b$")).toEqual(["a\\$b"]));
});

describe("maths in files", () => {
  it("inline maths comes back as written, TeX's backslashes and underscores too", () =>
    roundTrip("Inline $x^2 + y_1$ here, $\\{a, b\\}$ and $a*b*c$ and $[x](y)$.\n"));

  it("prices come back byte for byte", () =>
    roundTrip("It costs $5 and $10, or $5–$10, or USD$20; $20,000 or $30,000.\n\nA range: $5-$10.\n"));

  it("escaped dollars stay escaped, needed or not", async () => {
    await roundTrip("A \\$5 note, and \\$x\\$ is not maths.\n");
    await roundTrip("Write \\$x$ to show a dollar.\n");
  });

  it("an escaped dollar is a dollar sign in the editor, not maths", async () => {
    const { view } = await open("Write \\$x$ and $y$.\n");
    expect(view.state.doc.textContent).toBe("Write $x$ and $y$.");
  });

  it("a block", () => roundTrip("Before.\n\n$$\n\\int_0^1 f(x)\\,dx\n$$\n\nAfter.\n"));

  it("a block over several lines, with blank lines and $ inside", () =>
    roundTrip("$$\n\\begin{aligned}\na &= b \\\\\n\nc &= \\$d\n\\end{aligned}\n$$\n"));

  it("a block is a block in the editor, its text the TeX", async () => {
    const { view } = await open("$$\na^2\n$$\n");
    expect(view.state.doc.firstChild!.type.name).toBe("math_block");
    expect(view.state.doc.firstChild!.textContent).toBe("a^2");
  });

  it("an empty block", () => roundTrip("$$\n$$\n"));

  it("displayed maths within a line", () => roundTrip("Energy $$E = mc^2$$ inline.\n\n$$x$$\n"));

  it("in lists, quotes, tables and captions", async () => {
    await roundTrip("- one $a_i$\n- two $b^2$\n");
    await roundTrip("> Quote with $x$.\n>\n> $$\n> e^{i\\pi} = -1\n> $$\n");
    await roundTrip("| a     | b          |\n| ----- | ---------- |\n| $x_1$ | $\\|y\\|$ 5$ |\n");
    await roundTrip("![chart](a.png)\n\n*Figure 1.* Time grows as $O(n^2)$.\n");
  });

  it("in emphasis and links", () => roundTrip("**Bold $x$** and *$y$* and [see $z$](https://example.org).\n"));

  it("$$ with more after it on its line is not a block, and doesn't swallow what follows", async () => {
    await roundTrip("$$$ for the premium tier.\n\nNext paragraph.\n");
    const { view } = await open("$$ cash\n\nNext.\n");
    expect(view.state.doc.childCount).toBe(2);
  });

  it("a ```latex code block stays a code block", () => roundTrip("```latex\n\\frac{a}{b}\n```\n"));
});

describe("dollar signs typed in the editor", () => {
  it("are written as they are when they can't be read as maths", async () => {
    const { view, file } = await open("Text.\n");
    view.dispatch(view.state.tr.insertText(" It costs $5 and $10.", view.state.doc.firstChild!.nodeSize - 1));
    expect(file()).toBe("Text. It costs $5 and $10.\n");
  });

  it("typed maths is maths", async () => {
    const { view, file } = await open("Text.\n");
    view.dispatch(view.state.tr.insertText(" And $x^2$.", view.state.doc.firstChild!.nodeSize - 1));
    expect(file()).toBe("Text. And $x^2$.\n");
  });

  it("are escaped where formatting between them would make them maths in the file", async () => {
    const { view, file } = await open("Text.\n");
    const s = view.state.schema;
    const p = s.nodes.paragraph.create(null, [s.text("costs "), s.text("$5", [s.marks.strong.create()]), s.text(" or 3$x")]);
    view.dispatch(view.state.tr.replaceWith(0, view.state.doc.content.size, p));
    const saved = file();
    expect(saved).toBe("costs **\\$5** or 3$x\n");
    expect((await open(saved)).view.state.doc.textContent).toBe("costs $5 or 3$x");
  });

  it("a paragraph of only $$ is escaped, so it doesn't open a block", async () => {
    const { view, file } = await open("Text.\n\nMore.\n");
    view.dispatch(view.state.tr.insertText("$$", 1, 6));
    expect(file()).toBe("\\$\\$\n\nMore.\n");
  });
});

describe("in a live room", () => {
  it("maths, blocks and escaped dollars survive the room", async () => {
    const file = "# Title\n\nInline $x^2$ and \\$5.\n\n$$\na = b\n$$\n";
    const first = await open(file);
    const room = new Y.Doc();
    prosemirrorToYXmlFragment(first.view.state.doc, room.getXmlFragment("prosemirror"));
    const update = Y.encodeStateAsUpdate(room);
    const other = new Y.Doc();
    Y.applyUpdate(other, update);
    const joiner = await open("");
    const roomDoc = yXmlFragmentToProseMirrorRootNode(other.getXmlFragment("prosemirror"), joiner.view.state.schema);
    joiner.view.dispatch(joiner.view.state.tr.replaceWith(0, joiner.view.state.doc.content.size, roomDoc.content));
    expect(joiner.file()).toBe(file);
  });
});

describe("maths in counts and checks", () => {
  it("a formula counts as one word, inline or a block", async () => {
    const { view } = await open("Energy $E = mc^2$ is famous, as is $\\sum_{i=1}^n i$.\n\n$$\na + b = c\n$$\n");
    // Energy, (formula), is, famous, as, is, (formula), (block)
    expect(countWords(view.state.doc, "numeric" as never).text).toBe(8);
  });

  it("spelling and grammar skip maths, inline and blocks", async () => {
    const { view } = await open("We sett $\\mathrm{teh}\\,x$ here.\n\n$$\n\\mathrm{recieve}\n$$\n");
    const para = view.state.doc.firstChild!;
    const { text, skipped } = checkable(para);
    const tex = "$\\mathrm{teh}\\,x$";
    expect(text).toBe(`We sett ${" ".repeat(tex.length)} here.`);
    expect(skipped).toEqual([[8, 8 + tex.length]]);
    expect(checkableBlocks(view.state.doc).map((b) => b.text)).toEqual([text]);
  });
});

describe("find", () => {
  it("finds maths by its source, inline and in blocks", async () => {
    const { view } = await open("Area $A = \\pi r^2$ here.\n\n$$\n\\pi r^2\n$$\n");
    const found = findAll(view.state.doc, "\\pi r", { caseSensitive: false, wholeWord: false, regex: false, fuzzy: false });
    expect(found.map((m) => view.state.doc.textBetween(m.from, m.to))).toEqual(["\\pi r", "\\pi r"]);
  });
});
