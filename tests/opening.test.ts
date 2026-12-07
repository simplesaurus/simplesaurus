// @vitest-environment jsdom
// Opening a long document in pieces (src/format/opening.ts): the pieces
// must add up to the file, and only ever split before a heading.
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import { splitForOpening, SPLIT_FROM } from "../src/format/opening";
import { forEditor } from "../src/format/meta";

const guide = fs.readFileSync(`${__dirname}/../src/docs/guide.md`, "utf8");
const words = (s: string) => s.replace(/\s+/g, " ").trim();

describe("opening in pieces", () => {
  it("leaves a short document whole", () => {
    expect(splitForOpening("# A\n\nText.\n")).toEqual({ head: "# A\n\nText.\n", tail: "", rest: [] });
  });

  it("splits a long one before headings and plain paragraphs, and the pieces make the file", () => {
    const o = splitForOpening(guide);
    expect(guide.length).toBeGreaterThan(SPLIT_FROM);
    expect(o.rest.length).toBeGreaterThan(3);
    for (const piece of o.rest) expect(piece).toMatch(/^(#{1,6} |\p{L})/u);
    const body = o.tail ? o.head.slice(0, o.head.lastIndexOf(o.tail)) : o.head;
    expect(words([body, ...o.rest, o.tail].join("\n\n"))).toBe(words(guide));
  });

  it("opens whole a long document with a definition in its body: a reference to it from another piece would be read as text", () => {
    const filler = "Some words in a paragraph that goes on for a while. ".repeat(200);
    const end = ["## A", filler, "## B", filler, "## C", `${filler}[^end]`, "[^end]: At the end."].join("\n\n") + "\n";
    expect(splitForOpening(end).rest.length).toBeGreaterThan(0);
    const mid = ["## A", filler, "[^mid]: In the middle.", "## B", filler, "## C", `${filler}[^mid][^end]`, "[^end]: At the end."].join("\n\n") + "\n";
    expect(splitForOpening(mid)).toEqual({ head: mid, tail: "", rest: [] });
  });

  it("keeps code, maths and comments whole, and indented headings in place", () => {
    const filler = "Some words in a paragraph that goes on for a while. ".repeat(100);
    const md = [
      "# Title", filler,
      "## Code", "```md", "# not a heading", "", "## nor this", "```", filler,
      "- a list", "  # heading inside the list item", "", "  more of the item", filler,
      "$$", "x", "", "# not this either", "$$", filler,
      "<!-- a comment", "", "# still the comment", "-->", filler,
      "## End", filler,
      "[^a]: A source.", "", "<!-- simplesaurus:layout a4 -->", "",
    ].join("\n\n");
    const o = splitForOpening(md);
    for (const piece of [o.head, ...o.rest]) {
      expect((piece.match(/^```/gm) ?? []).length % 2).toBe(0);
      expect((piece.match(/^\$\$/gm) ?? []).length % 2).toBe(0);
      expect((piece.match(/<!--/g) ?? []).length).toBe((piece.match(/-->/g) ?? []).length);
    }
    // The definitions and the hidden block come with the start.
    expect(o.tail).toBe("[^a]: A source.\n\n<!-- simplesaurus:layout a4 -->");
    expect(o.head.endsWith(`${o.tail}\n`)).toBe(true);
  });
});

// In the editor: the pieces make the same document as the whole file.
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { reviewSchema } from "../src/review/model";
import { docFromFile, reviewPlugin } from "../src/review/plugin";
import { addPiece, putIn, tailNodesOf } from "../src/open-in-pieces";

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
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin())
    .create();
  await new Promise((r) => setTimeout(r));
  return { view: e.action((ctx) => ctx.get(editorViewCtx)), ctx: ctxRef };
}

describe("opening in pieces, in the editor", () => {
  it("makes the same document as opening the file whole", async () => {
    // The guide, with a suggestion, a note and a footnote to carry along.
    const md = guide.replace("Technical reference", "Technical <!--del-->old <!--/del-->reference<!--add: guide-->")
      + "\n\nA cited claim.[^src] <!--note: check this-->Noted text.<!--/note-->\n\n[^src]: A source, 2024.\n\n<!-- simplesaurus:layout a4 -->\n";
    // As the app opens it (app.ts): the file as the editor takes it, then split.
    const o = splitForOpening(forEditor(md));
    expect(o.rest.length).toBeGreaterThan(3);
    const { view, ctx } = await editor(o.head);
    const tailNodes = tailNodesOf(ctx, o);
    for (const piece of o.rest) putIn(view, addPiece(ctx, view.state.tr, piece, o.tail, tailNodes));
    const whole = docFromFile(ctx, md);
    // Notes get fresh ids when read; compare without them.
    const strip = (d: typeof whole) => JSON.stringify(d.toJSON()).replace(/"id":"[^"]*"/g, '"id":""');
    // The first block that differs, if any (readable when it fails).
    const a = view.state.doc, b = whole;
    let first = -1;
    for (let i = 0; i < Math.max(a.childCount, b.childCount); i++) {
      const x = i < a.childCount ? strip(a.child(i)) : "(none)", y = i < b.childCount ? strip(b.child(i)) : "(none)";
      if (x !== y) {
        first = i;
        let c = 0;
        while (x[c] === y[c]) c++;
        expect(x.slice(Math.max(0, c - 150), c + 150)).toBe(y.slice(Math.max(0, c - 150), c + 150));
        break;
      }
    }
    expect(first).toBe(-1);
    expect(a.childCount).toBe(b.childCount);
    // (It builds the whole guide in the editor twice: slow on a busy machine.)
  }, 30_000);

  it("finds the end of the file whatever the text before it keeps of it", async () => {
    // A chart makes the file be read as a save would write it, and that
    // drops the hidden line of an equation the text doesn't hold: so the
    // start (with the chart) and the end read alone don't have the same
    // number of blocks at the end.
    const chart = "```bar\nA │██ 2\n```";
    const section = (n: number) => `## Section ${n}\n\n${"Plain words in a paragraph. ".repeat(30)}`;
    const body = [chart, ...Array.from({ length: 40 }, (_, n) => section(n)), "$$\nx = 1 \\tag{1}\n$$", "Last.[^src]"].join("\n\n");
    const md = `# Title\n\n${body}\n\n[^src]: A source.\n\n<!-- simplesaurus:equation eq-equation 00000000 -->\n\n<!-- simplesaurus:layout a4 -->\n`;
    const o = splitForOpening(forEditor(md));
    expect(o.rest.length).toBeGreaterThan(3);
    const { view, ctx } = await editor(o.head);
    const tailNodes = tailNodesOf(ctx, o);
    for (const piece of o.rest) putIn(view, addPiece(ctx, view.state.tr, piece, o.tail, tailNodes));
    const texts: string[] = [];
    view.state.doc.forEach((n) => texts.push(n.type.name === "heading" ? n.textContent : n.type.name));
    expect(texts.filter((t) => t.startsWith("Section")).length).toBe(40);
    expect(texts.indexOf("footnote_definition")).toBeGreaterThan(texts.indexOf("Section 39"));
    expect(view.state.doc.textContent).not.toContain("simplesaurusPieceEndsHere");
  }, 30_000);
});
