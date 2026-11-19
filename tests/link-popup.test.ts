// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { getMarkdown } from "@milkdown/kit/utils";
import { linkRange, removeLink, updateLink } from "../src/link-popup";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  const posOf = (s: string) => {
    let p = -1;
    view.state.doc.descendants((n, pos) => {
      if (p < 0 && n.isText && n.text!.includes(s)) p = pos + n.text!.indexOf(s);
    });
    return p;
  };
  return { view, posOf, md: () => e.action(getMarkdown()).trim() };
}

describe("editing links", () => {
  it("finds the whole link, even across formatting", async () => {
    const { view, posOf } = await editor("See [the **Valkey** docs](https://valkey.io/docs) now.");
    const r = linkRange(view.state.doc, posOf("Valkey"))!;
    expect(r.text).toBe("the Valkey docs");
    expect(r.mark.attrs.href).toBe("https://valkey.io/docs");
  });

  it("text can differ from the address", async () => {
    const { view, posOf, md } = await editor("See https://valkey.io/docs now.\n\n[x](https://x.io)");
    // make the bare address a link first
    const from = posOf("https://valkey.io/docs");
    view.dispatch(view.state.tr.addMark(from, from + 22, view.state.schema.marks.link.create({ href: "https://valkey.io/docs" })));
    updateLink(view, linkRange(view.state.doc, from)!, "Valkey documentation", "https://valkey.io/docs");
    expect(md()).toContain("See [Valkey documentation](https://valkey.io/docs) now.");
  });

  it("changing only the address keeps the text and its formatting", async () => {
    const { view, posOf, md } = await editor("See [the **Valkey** docs](https://old.io) now.");
    const r = linkRange(view.state.doc, posOf("Valkey"))!;
    updateLink(view, r, r.text, "https://valkey.io");
    expect(md()).toBe("See [the **Valkey** docs](https://valkey.io) now.");
    removeLink(view, linkRange(view.state.doc, posOf("Valkey"))!);
    expect(md()).toBe("See the **Valkey** docs now.");
  });
});
