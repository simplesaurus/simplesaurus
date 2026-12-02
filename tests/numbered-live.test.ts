// @vitest-environment jsdom
// A document with numbered headings, a contents list and numbered tables,
// equations and theorems, shared live: the room carries all of it, and what
// one person changes reads the same for the other.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import * as Y from "yjs";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { figurePlugin } from "../src/figure-plugin";
import { numberedOf, numberedPlugin } from "../src/numbered-plugin";
import { headingsPlugin } from "../src/headings-plugin";
import { metaHide } from "../src/meta-blocks";
import { maths } from "../src/maths";
import { obsidianStringify } from "../src/obsidian";
import { forEditor, metaToEnd } from "../src/format/meta";
import { normalise } from "../cli/core";

async function app(fileText: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, forEditor(fileText)); c = ctx; })
    .config(obsidianStringify)
    .config((ctx) => ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const })))
    .use(commonmark).use(gfm).use(maths).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(figurePlugin).use(numberedPlugin).use(headingsPlugin)
    .create();
  await new Promise((r) => setTimeout(r, 20));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

const DOC = normalise(`# Paper

## Contents

<!-- simplesaurus:contents -->

## 1 Intro

See [[sec:Method]], [[tbl:tbl-sizes]], [[eq:eq-equation]] and [[thm:thm-bound]].

## 2 Method

*Table 1.* Sizes.

| A | B |
| - | - |
| 1 | 2 |

$$
x = 1 \\tag{1}
$$

**Theorem 1 (Bound).** It holds.
`);

describe("a numbered document shared live", () => {
  it("goes through the room whole, and one person's new section and theorem read the same for the other", async () => {
    const first = await app(DOC);
    expect(first.file()).toBe(DOC);
    const room = new Y.Doc();
    const joiner = await app(DOC);
    const send = () => {
      prosemirrorToYXmlFragment(first.view.state.doc, room.getXmlFragment("prosemirror"));
      const roomDoc = yXmlFragmentToProseMirrorRootNode(room.getXmlFragment("prosemirror"), joiner.view.state.schema);
      joiner.view.dispatch(joiner.view.state.tr.replaceWith(0, joiner.view.state.doc.content.size, roomDoc.content));
    };
    send();
    // (A table's column alignment doesn't go through this test's room: not numbering's.)
    const same = (t: string) => t.replace(/^\|.*$/gm, "|");
    expect(same(joiner.file())).toBe(same(DOC));
    // A section above Method, and a theorem above the first.
    const { schema } = first.view.state;
    let method = 0;
    first.view.state.doc.forEach((n, p) => { if (n.textContent === "2 Method") method = p; });
    first.view.dispatch(first.view.state.tr.insert(method, schema.nodes.heading.create({ level: 2 }, schema.text("Background"))));
    const thm = numberedOf(first.view.state.doc).find((x) => x.kind === "theorem")!;
    first.view.dispatch(first.view.state.tr.insert(thm.pos, schema.nodes.paragraph.create(null, [schema.text("Theorem 1.", [schema.marks.strong.create()]), schema.text(" An earlier result.")])));
    send();
    const out = first.file();
    expect(out).toContain("- [3 Method](#3-method)");
    expect(out).toContain("See [Section 3](#3-method), [Table 1](#tbl-sizes), [Equation 1](#eq-equation) and [Theorem 2](#thm-bound).");
    expect(same(joiner.file())).toBe(same(out));
    // The joiner's own editor finds nothing left to put right.
    let see = 0;
    joiner.view.state.doc.forEach((n, p) => { if (n.textContent.startsWith("See ")) see = p; });
    joiner.view.dispatch(joiner.view.state.tr.insertText("ZZ", see + 1));
    expect(same(joiner.file().replace("ZZ", ""))).toBe(same(out));
  });
});
