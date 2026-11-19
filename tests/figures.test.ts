// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { diagramCaption, entryTitle, figureId, figureMarkdown, figureProblems, figuresIn, rawArchived, renumberFigures, stripFigures } from "../src/figures";

const IMG = "https://web.archive.org/web/20261117093000id_/https://example.com/a.png";
const fig = (id: string, caption: string) => figureMarkdown({ id, source: "valkey", adapted: id === "fig-b", original: "https://example.com/a.png" }, IMG, caption, "Valkey 8.0 performance");
const doc = (body: string) => `# Doc\n\n${body}\n\n[^valkey]: Linux Foundation (2024). *Valkey 8.0 performance*. <https://valkey.io>\n`;

describe("figures", () => {
  it("writes plain Markdown a reader understands, with a credit line", () => {
    const md = fig("fig-a", "Request latency by cache size");
    expect(md).toContain("![Request latency by cache size](" + IMG + ")");
    expect(md).toContain("*Figure 0.* Request latency by cache size. From *Valkey 8.0 performance*, [^valkey]<!--cite: narrative-->.");
    expect(figuresIn(md)[0]).toMatchObject({ id: "fig-a", source: "valkey", adapted: false, original: "https://example.com/a.png" });
    expect(fig("fig-b", "x")).toContain("Adapted from");
  });

  it("numbers figures in order and keeps references in step", () => {
    let md = doc(`See [[fig:fig-b]] and [[fig:fig-a]].\n\n${fig("fig-a", "First")}\n\n${fig("fig-b", "Second")}\n\nAgain, Figure 7<!--fig: fig-a--> and [[fig:nope]].`);
    md = renumberFigures(md);
    expect(md).toContain("See Figure 2<!--fig: fig-b--> and Figure 1<!--fig: fig-a-->.");
    expect(md).toContain("*Figure 1.* First.");
    expect(md).toContain("*Figure 2.* Second.");
    expect(md).toContain("Again, Figure 1<!--fig: fig-a--> and Figure ?<!--fig: nope-->.");
    expect(figureProblems(md)).toEqual([expect.stringContaining("“nope”")]);
    // moving a figure renumbers everything
    const moved = renumberFigures(md.replace(fig("fig-a", "First").replace("Figure 0", "Figure 1"), "").replace("Again,", `${fig("fig-a", "First")}\n\nAgain,`));
    expect(moved).toContain("See Figure 1<!--fig: fig-b--> and Figure 2<!--fig: fig-a-->.");
  });

  it("export keeps the visible text only", () => {
    const md = renumberFigures(doc(`As [[fig:fig-a]] shows.\n\n${fig("fig-a", "First")}`));
    const out = stripFigures(md);
    expect(out).toContain("As Figure 1 shows.");
    expect(out).not.toMatch(/simplesaurus:figure|<!--fig:/);
  });

  it("checks images are archived copies and sources have entries", () => {
    const bad = fig("fig-a", "First").replace(IMG, "https://example.com/a.png").replace("source=valkey", "source=gone");
    expect(figureProblems(bad)).toEqual([expect.stringContaining("isn't an archived copy"), expect.stringContaining("[^gone]")]);
  });

  it("helpers", () => {
    expect(figureId("Request latency by cache size", ["fig-request-latency-cache"])).toBe("fig-request-latency-cache-2");
    expect(entryTitle(doc(""), "valkey")).toBe("Valkey 8.0 performance");
    expect(rawArchived("http://web.archive.org/web/20261117093000/https://e.com/a.png")).toBe(IMG.replace("example.com", "e.com"));
    expect(rawArchived("https://web.archive.org/web/20261117093000im_/https://e.com/a.png")).toBe(IMG.replace("example.com", "e.com"));
  });
});

// ------------------------------------------------------------ in the editor
import { vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { figurePlugin, figuresOf } from "../src/figure-plugin";

async function editor(md: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, md); c = ctx; })
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(figurePlugin)
    .create();
  await new Promise((r) => setTimeout(r, 10));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => fileMarkdown(c, view.state.doc).trim() };
}

describe("figures in the editor", () => {
  const two = renumberFigures(doc(`As [[fig:fig-b]] shows.\n\n${fig("fig-a", "First")}\n\n${fig("fig-b", "Second")}`));

  it("load and save unchanged, with references as marks", async () => {
    const { view, file } = await editor(two);
    expect(view.dom.querySelector(".figure-ref")?.textContent).toBe("Figure 2");
    expect(figuresOf(view.state.doc).map((f) => [f.id, f.number, f.caption.slice(0, 6)])).toEqual([["fig-a", 1, "First."], ["fig-b", 2, "Second"]]);
    expect(view.dom.querySelectorAll(".simplesaurus-meta")).toHaveLength(2);
    expect(file()).toBe(two.trim());
  });

  it("renumbers captions and references when a figure is removed", async () => {
    const { view, file } = await editor(two);
    const first = figuresOf(view.state.doc)[0];
    const end = first.commentPos + view.state.doc.nodeAt(first.commentPos)!.nodeSize;
    view.dispatch(view.state.tr.delete(first.imagePos!, end));
    expect(file()).toContain("As Figure 1<!--fig: fig-b--> shows.");
    expect(file()).toContain("*Figure 1.* Second.");
  });
});

describe("diagrams and charts as figures", () => {
  it("are numbered with image figures and have no credit line or problems", () => {
    const md = renumberFigures(doc(`See [[fig:fig-chart]].\n\n${fig("fig-a", "First")}\n\n\`\`\`text\nA │██ 1\n\`\`\`\n\n${diagramCaption("fig-chart", "Timings")}`));
    expect(md).toContain("See Figure 2<!--fig: fig-chart-->.");
    expect(md).toContain("*Figure 2.* Timings.\n\n<!-- simplesaurus:figure fig-chart diagram -->");
    expect(figuresIn(md)[1]).toMatchObject({ id: "fig-chart", diagram: true });
    expect(figureProblems(md)).toEqual([]);
  });
});
