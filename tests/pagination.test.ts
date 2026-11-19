// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import { serializerCtx } from "@milkdown/kit/core";
import { layout, withPageBreaks, A4_LONG as PAGE_H, MARGIN } from "../src/pagination";

const CONTENT = PAGE_H - 2 * MARGIN;
/** Blocks of the given heights, 10px apart. */
const blocks = (...hs: number[]) => {
  let y = 0;
  return hs.map((h, i) => {
    const b = { pos: i * 10, top: y, bottom: y + h };
    y += h + 10;
    return b;
  });
};

describe("laying out A4 pages", () => {
  it("everything on one page when it fits", () => {
    expect(layout(blocks(100, 200, 300)).breaks).toEqual([]);
  });
  it("breaks before the block that would cross the bottom, and records the space left", () => {
    const { breaks } = layout(blocks(500, 300, 200));
    expect(breaks).toEqual([{ pos: 20, fill: CONTENT - 810, page: 1 }]);
  });
  it("a block taller than a page runs over instead of looping", () => {
    const { breaks } = layout(blocks(100, CONTENT + 400, 100));
    expect(breaks.map((b) => b.pos)).toEqual([10, 20]);
  });
  it("keeps a heading with the block after it", () => {
    const b = blocks(500, 40, 400, 200);
    b[1].keep = true; // a heading at 510..550, then a 400px block that doesn't fit
    const { breaks } = layout(b);
    expect(breaks.map((x) => x.pos)).toEqual([10]);
    expect(breaks[0].fill).toBe(CONTENT - 500);
  });

  it("a page that is all headings still breaks somewhere", () => {
    const b = blocks(...Array(40).fill(30));
    b.forEach((x) => (x.keep = true));
    expect(layout(b).breaks.length).toBeGreaterThan(0);
  });

  it("many pages: whole blocks per page", () => {
    const perPage = Math.floor((CONTENT - 200) / 210) + 1; // 200px blocks, 10px apart
    expect(layout(blocks(...Array(30).fill(200))).breaks.length).toBe(Math.ceil(30 / perPage) - 1);
  });
});

describe("exporting page breaks", () => {
  it("each break becomes an intentionally empty line", async () => {
    const root = document.createElement("div");
    const e = await Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, "# Title\n\nPage one.\n\nPage two.\n\nStill two.");
      })
      .use(commonmark).use(gfm)
      .create();
    const view = e.action((ctx) => ctx.get(editorViewCtx));
    let posOfPageTwo = -1;
    view.state.doc.forEach((n, pos) => {
      if (n.textContent === "Page two.") posOfPageTwo = pos;
    });
    const doc = withPageBreaks(view.state.doc, [{ pos: posOfPageTwo, fill: 0, page: 1 }]);
    const md = e.action((ctx) => ctx.get(serializerCtx)(doc)).trim();
    expect(md).toBe("# Title\n\nPage one.\n\n&nbsp;\n\nPage two.\n\nStill two.");
    expect(e.action(getMarkdown()).trim()).not.toContain("&nbsp;"); // the document itself is untouched
  });
});

describe("layout is stored in the document", () => {
  it("as a hidden tag at the end, only when it isn't the default", async () => {
    const { layoutOf, setLayout } = await import("../src/pagination");
    const { sourcesToEnd, stripSources } = await import("../src/diagrams/plugin");
    const root = document.createElement("div");
    const e = await Editor.make()
      .config((ctx) => {
        ctx.set(rootCtx, root);
        ctx.set(defaultValueCtx, "# Report\n\nText.");
      })
      .use(commonmark).use(gfm)
      .create();
    const view = e.action((ctx) => ctx.get(editorViewCtx));
    const md = () => sourcesToEnd(e.action(getMarkdown())).trim();
    expect(layoutOf(view.state.doc).layout).toBe("page");
    setLayout(view, "a4-landscape");
    expect(md()).toBe("# Report\n\nText.\n\n<!-- simplesaurus:layout a4-landscape -->");
    expect(layoutOf(view.state.doc).layout).toBe("a4-landscape");
    setLayout(view, "a4-book");
    expect(md().match(/simplesaurus:layout/g)).toHaveLength(1);
    expect(stripSources(md())).not.toContain("layout");
    setLayout(view, "page");
    expect(md()).toBe("# Report\n\nText.");
  });
});

describe("layout over a long document", () => {
  it("counts margins between blocks once, as the browser collapses them", () => {
    // 40 paragraphs, 50px tall with 10px margins: in the page they sit 60px
    // apart (margins collapse), not 70.
    const boxes = Array.from({ length: 40 }, (_, i) => ({ pos: i, top: i * 60, bottom: i * 60 + 60 }));
    const { breaks } = layout(boxes, 600);
    // 10 blocks (600px) per page: a break before blocks 10, 20 and 30.
    expect(breaks.map((b) => b.pos)).toEqual([10, 20, 30]);
    expect(breaks.every((b) => b.fill === 0)).toBe(true);
  });
});
