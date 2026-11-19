// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { getMarkdown } from "@milkdown/kit/utils";
import { bareLinks, findBareLinks, makeAllLinks, makeLink } from "../src/bare-links";

// commonmark only (no GFM), so plain addresses stay plain text as they do
// when typed into the editor.
async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(bareLinks)
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, md: () => e.action(getMarkdown()).trim() };
}

describe("plain-text addresses", () => {
  it("finds them, but not in links or code, and trims sentence punctuation", async () => {
    const { view } = await editor("See https://valkey.io/docs. Also www.redis.io, [linked](https://x.io) and `https://code.io`.\n\n```\nhttps://block.io\n```");
    expect(findBareLinks(view.state.doc).map((l) => [l.url, l.href])).toEqual([
      ["https://valkey.io/docs", "https://valkey.io/docs"],
      ["www.redis.io", "https://www.redis.io"],
    ]);
    expect(view.dom.querySelectorAll(".bare-link")).toHaveLength(2);
  });

  it("converts one, with a title, or all", async () => {
    const a = await editor("See https://valkey.io/docs and https://redis.io today.");
    makeLink(a.view, findBareLinks(a.view.state.doc)[0], "Valkey Documentation");
    expect(a.md()).toBe("See [Valkey Documentation](https://valkey.io/docs) and https://redis.io today.");
    makeAllLinks(a.view);
    expect(a.md()).toBe("See [Valkey Documentation](https://valkey.io/docs) and <https://redis.io> today.");
    expect(findBareLinks(a.view.state.doc)).toHaveLength(0);
  });
});
