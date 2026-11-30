// @vitest-environment jsdom
// The hidden blocks at the end of a file (src/format/meta.ts), and how the
// editor changes them (src/meta-blocks.ts).
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { history } from "@milkdown/kit/plugin/history";
import { cleanMarkdown, metaBlocks, metaToEnd, parseMeta, readMeta, setMeta, stripMeta, writeMeta } from "../src/format/meta";
import { reviewSchema } from "../src/review/model";
import { fileMarkdown, reviewPlugin, setSuggesting } from "../src/review/plugin";
import { readAttachments, setAttachments } from "../src/attachments";
import { setArchive } from "../src/archive-store";
import { markNotClaim } from "../src/claims-check";
import { setLayout } from "../src/pagination";

describe("hidden blocks", () => {
  it("read back exactly what was written, even text holding -->", () => {
    const body = "A --> B\nliteral &#45; stays\n";
    const block = writeMeta("diagram", "flow 0a r2", body);
    expect(block.match(/-->/g)).toHaveLength(1);
    expect(parseMeta(block)).toEqual({ kind: "diagram", head: "flow 0a r2", body: body.trimEnd() });
  });

  it("with no body are one line", () => {
    expect(writeMeta("layout", "a4")).toBe("<!-- simplesaurus:layout a4 -->");
    expect(parseMeta("<!-- simplesaurus:layout a4 -->")).toEqual({ kind: "layout", head: "a4", body: "" });
  });

  it("are only whole lines: an example in inline code is text", () => {
    const md = "Write `<!-- simplesaurus:layout NAME -->` to set it.\n";
    expect(readMeta(md, "layout")).toEqual([]);
    expect(setMeta(md, "layout", writeMeta("layout", "a4"))).toBe(`${md}\n<!-- simplesaurus:layout a4 -->\n`);
  });

  it("move to the end on save, and are left out of exports", () => {
    const md = "# T\n\n<!-- simplesaurus:archive\na b\n-->\n\nText.\n";
    expect(metaToEnd(md)).toBe("# T\n\nText.\n\n<!-- simplesaurus:archive\na b\n-->\n");
    expect(stripMeta(md)).toBe("# T\n\nText.\n");
    expect(cleanMarkdown(md)).toBe("# T\n\nText.\n");
  });

  it("replace every block of their kind and keep the others", () => {
    const md = "# T\n\n<!-- simplesaurus:layout a4 -->\n\n<!-- simplesaurus:archive\na b\n-->\n\n<!-- simplesaurus:layout full -->\n";
    const next = setMeta(md, "layout", null);
    expect(readMeta(next, "layout")).toEqual([]);
    expect(metaBlocks(next)).toEqual(["<!-- simplesaurus:archive\na b\n-->"]);
  });
});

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
  await new Promise((r) => setTimeout(r));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => metaToEnd(fileMarkdown(ctxRef, view.state.doc)) };
}

describe("hidden blocks in the editor", () => {
  it("are the app's own changes: Suggesting mode leaves them alone", async () => {
    const { view, file } = await editor("# Essay\n\nText, [a link](https://a.example/x).\n");
    setSuggesting(view, true);
    setAttachments(view, [{ path: ".attachments/brief-1.pdf", label: "Brief", brief: true }]);
    setArchive(view, "https://a.example/x", "https://web.archive.org/web/2026/https://a.example/x");
    markNotClaim(view, "Text, a link.");
    setLayout(view, "a4");
    const md = file();
    expect(md).not.toMatch(/<!--(add|del)/);
    expect(readMeta(md, "attachments")).toHaveLength(1);
    // Archived: the link itself goes to the copy (format/archive.ts), not a suggestion.
    expect(md).toContain("[a link](https://web.archive.org/web/2026/https://a.example/x)");
    expect(readMeta(md, "not-claims")).toHaveLength(1);
    expect(readMeta(md, "layout")[0].head).toBe("a4");
    expect(readAttachments(view.state.doc)).toEqual([{ path: ".attachments/brief-1.pdf", label: "Brief", brief: true }]);
  });

  it("are replaced, never duplicated", async () => {
    const { view, file } = await editor("# Essay\n\nText.\n");
    setAttachments(view, [{ path: ".attachments/a.pdf", label: "A", brief: false }]);
    setAttachments(view, [{ path: ".attachments/b.pdf", label: "B", brief: false }]);
    setAttachments(view, []);
    setAttachments(view, [{ path: ".attachments/c.pdf", label: "C", brief: false }]);
    expect(readMeta(file(), "attachments").map((m) => m.body)).toEqual([".attachments/c.pdf | C"]);
  });
});
