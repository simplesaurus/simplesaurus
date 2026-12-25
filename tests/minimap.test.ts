// @vitest-environment jsdom
// The minimap (src/minimap.ts): what it draws for each block of the
// document, and how a point on it maps to the document's scroll position.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { MAX_SCALE, fit, pictureHeight, scrollTopAt, sectionAt, shapesOf, stripWidth, viewBox, yAt } from "../src/minimap";
import { settings, update } from "../src/settings";

async function docOf(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(gfm)
    .create();
  return e.action((ctx) => ctx.get(editorViewCtx)).state.doc;
}

describe("the minimap's picture of a document", () => {
  it("draws each block as what it is, and leaves hidden blocks out", async () => {
    const doc = await docOf(
      [
        "# Masking test data",
        "",
        "Masking keeps every value realistic.",
        "",
        "## How it works",
        "",
        "```sql",
        "select 1;",
        "```",
        "",
        "```",
        "┌──────┐",
        "│ Mask │",
        "└──────┘",
        "```",
        "",
        "| a | b |",
        "| - | - |",
        "| 1 | 2 |",
        "| 3 | 4 |",
        "",
        "- one",
        "- two",
        "",
        "> A quote.",
        "",
        "---",
        "",
        "![A chart](chart.png)",
        "",
        "<!-- simplesaurus:archive\nhttps://a.io https://web.archive.org/web/1/https://a.io\n-->",
      ].join("\n"),
    );
    const shapes = shapesOf(doc);
    expect(shapes.map((s) => s.kind)).toEqual(["heading", "text", "heading", "code", "figure", "table", "list", "quote", "rule", "figure"]);
    expect(shapes[0]).toMatchObject({ level: 1, label: "Masking test data" });
    expect(shapes[2]).toMatchObject({ level: 2, label: "How it works" });
    expect(shapes[1].chars).toBe("Masking keeps every value realistic.".length);
    // A table's rows, header included, for its grid.
    expect(shapes[5].rows).toBe(3);
    // Each shape knows where it is, for marks inside it.
    for (const s of shapes) expect(doc.nodeAt(s.pos)?.nodeSize).toBe(s.size);
  });
});

describe("the section named on hover", () => {
  const blocks = [
    { kind: "heading" as const, label: "Overview", top: 100 },
    { kind: "text" as const, label: "", top: 150 },
    { kind: "heading" as const, label: "Saving", top: 400 },
  ];
  it("is the last heading above the pointer, or the first above them all", () => {
    expect(sectionAt(blocks, 0)).toBe("Overview");
    expect(sectionAt(blocks, 120)).toBe("Overview");
    expect(sectionAt(blocks, 399)).toBe("Overview");
    expect(sectionAt(blocks, 400)).toBe("Saving");
    expect(sectionAt(blocks, 9000)).toBe("Saving");
    expect(sectionAt([], 10)).toBe("");
  });
});

describe("the minimap's scale and the box on it", () => {
  it("fits a long document into the strip, and draws a short one no larger than its cap", () => {
    expect(fit(40000, 800)).toBeCloseTo(0.02);
    expect(fit(1000, 800)).toBe(MAX_SCALE);
    expect(fit(0, 800)).toBe(MAX_SCALE);
  });

  it("is as tall as its picture: a short document's leaves the rest of the side alone", () => {
    expect(pictureHeight(1000, 800)).toBe(Math.ceil(1000 * MAX_SCALE));
    expect(pictureHeight(40000, 800)).toBe(800);
    expect(pictureHeight(0, 800)).toBe(0);
  });

  it("marks the part on screen", () => {
    expect(viewBox(10000, 900, 0.02)).toEqual({ top: 200, height: 18 });
  });

  it("scrolls the document to a point pressed on it, and back again", () => {
    const g = { scale: 0.02, scrollHeight: 40000, clientHeight: 900 };
    // Pressed outside the box: that point comes to the middle of the window.
    expect(scrollTopAt(400, 9, g)).toBe(20000 - 450);
    // Dragged by the box's top edge: the box's top follows the pointer.
    const box = viewBox(scrollTopAt(300, 0, g), g.clientHeight, g.scale);
    expect(box.top).toBeCloseTo(300);
    // Never past either end.
    expect(scrollTopAt(-50, 0, g)).toBe(0);
    expect(scrollTopAt(5000, 0, g)).toBe(40000 - 900);
  });

  it("puts a position inside a block in proportion along it", () => {
    const blocks = [
      { pos: 0, size: 10, top: 100, height: 40 },
      { pos: 10, size: 100, top: 160, height: 200 },
    ];
    expect(yAt(blocks, 0)).toBe(100);
    expect(yAt(blocks, 60)).toBe(260);
    // After the last block: its end.
    expect(yAt(blocks, 500)).toBe(360);
    expect(yAt([], 5)).toBe(0);
  });

  it("narrows in a narrow window, and hides when there's no room beside the page", () => {
    expect(stripWidth(400)).toBe(96);
    expect(stripWidth(70)).toBe(46);
    expect(stripWidth(40)).toBe(0);
  });
});

describe("the minimap setting", () => {
  it("is on until switched off, and switching it tells the window without redrawing the document", async () => {
    expect(settings.minimap).toBe(true);
    const heard: string[] = [];
    window.addEventListener("simplesaurus:settings", () => heard.push("settings"));
    window.addEventListener("simplesaurus:minimap", () => heard.push("minimap"));
    await update({ minimap: false });
    expect(settings.minimap).toBe(false);
    expect(heard).toEqual(["minimap"]);
    await update({ minimap: true });
  });
});
