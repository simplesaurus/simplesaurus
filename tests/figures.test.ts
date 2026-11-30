// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { captionKey, diagramCaption, dropDeletedFigures, entryTitle, figureId, figureMarkdown, figureProblems, figuresIn, figuresToEnd, pandocFigures, plainCaption, rawArchived, readFigures, renumberFigures, stripFigures, tieFigure } from "../src/figures";
import { metaToEnd, cleanMarkdown, forEditor } from "../src/format/meta";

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
    expect(md).toContain("See [Figure 2](#fig-b) and [Figure 1](#fig-a).");
    expect(md).toContain("*Figure 1.* First.");
    expect(md).toContain("*Figure 2.* Second.");
    expect(md).toContain("Again, [Figure 1](#fig-a) and [Figure ?](#nope).");
    expect(figureProblems(md)).toEqual([expect.stringContaining("“nope”")]);
    // moving a figure renumbers everything
    const moved = renumberFigures(md.replace(fig("fig-a", "First").replace("Figure 0", "Figure 1"), "").replace("Again,", `${fig("fig-a", "First")}\n\nAgain,`));
    expect(moved).toContain("See [Figure 1](#fig-b) and [Figure 2](#fig-a).");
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
    expect(file()).toContain("As [Figure 1](#fig-b) shows.");
    expect(file()).toContain("*Figure 1.* Second.");
  });
});

describe("diagrams and charts as figures", () => {
  it("are numbered with image figures and have no credit line or problems", () => {
    const md = renumberFigures(doc(`See [[fig:fig-chart]].\n\n${fig("fig-a", "First")}\n\n\`\`\`text\nA │██ 1\n\`\`\`\n\n${diagramCaption("fig-chart", "Timings")}`));
    expect(md).toContain("See [Figure 2](#fig-chart).");
    expect(md).toContain(`*Figure 2.* Timings.\n\n<!-- simplesaurus:figure fig-chart ${captionKey("Timings.")} diagram -->`);
    expect(figuresIn(md)[1]).toMatchObject({ id: "fig-chart", diagram: true });
    expect(figureProblems(md)).toEqual([]);
  });
});

// ------------------------------------------------- details at the end

const key = (caption: string) => captionKey(plainCaption(caption));
const CAP_A = "First. From *Valkey 8.0 performance*, [^valkey]<!--cite: narrative-->.";
const A_OLD = "<!-- simplesaurus:figure fig-a source=valkey original=https://example.com/a.png -->";
const A_NEW = (k = key(CAP_A)) => `<!-- simplesaurus:figure fig-a ${k} source=valkey original=https://example.com/a.png -->`;
const B_NEW = (k = key("Timings.")) => `<!-- simplesaurus:figure fig-b ${k} diagram -->`;
const REFS = "[^valkey]: Linux Foundation (2024). *Valkey 8.0 performance*. <https://valkey.io>";
const ART = "```text\nA │██ 1\n```";
const BODY = (a = CAP_A, b = "Timings.") =>
  `# Doc\n\nAs Figure 2<!--fig: fig-b--> shows, and Figure 1<!--fig: fig-a-->.\n\n![First](${IMG})\n\n*Figure 1.* ${a}\n\n${ART}\n\n*Figure 2.* ${b}`;
/** A file from before the details moved: each after its caption. */
const OLD = `${BODY().replace(CAP_A, `${CAP_A}\n\n${A_OLD}`).replace("*Figure 2.* Timings.", "*Figure 2.* Timings.\n\n<!-- simplesaurus:figure fig-b diagram -->")}\n\n${REFS}\n`;
/** The same file now: the body plain Markdown, the details at the end. */
// Saved, references to figures are links.
const linked = (s: string) => s.replace(/Figure (\d+|\?)<!--fig: ([a-z0-9-]+)-->/g, "[Figure $1](#$2)");
/** The details moved to the end (references are written as links by the editor and the command, not here). */
const MOVED = `${BODY()}\n\n${REFS}\n\n${A_NEW()}\n\n${B_NEW()}\n`;
const NEW = linked(MOVED);

describe("figure details at the end of the file", () => {
  it("the key is the caption's words: not its number, Markdown, citations or references", () => {
    expect(captionKey("Timings.")).toBe("7cfefe0c"); // fixed: files depend on it
    expect(key("Timings")).toBe(key("*Timings.*"));
    expect(key(CAP_A)).toBe(captionKey("Figure 3. First. From Valkey 8.0 performance, ."));
    expect(key("See [the plan](a/plan.md) and [Figure 2](#x), `code`.")).toBe(captionKey("See the plan and , code."));
    expect(key("Timings")).not.toBe(key("Timing"));
  });

  it("an old file is read as before, and saved in the new form", () => {
    expect(figuresIn(OLD).map((f) => [f.id, f.number, f.old])).toEqual([["fig-a", 1, true], ["fig-b", 2, true]]);
    expect(figuresIn(NEW).map((f) => [f.id, f.number, f.old, f.source])).toEqual([["fig-a", 1, false, "valkey"], ["fig-b", 2, false, ""]]);
    expect(metaToEnd(OLD)).toBe(MOVED);
    expect(metaToEnd(NEW)).toBe(NEW);
    expect(forEditor(OLD)).toBe(MOVED);
    expect(figureProblems(OLD)).toEqual([]);
    expect(figureProblems(NEW)).toEqual([]);
  });

  it("old details in the body don't move with other hidden blocks before they're converted", () => {
    const withLayout = OLD.replace(REFS, `${REFS}\n\n<!-- simplesaurus:layout a4 -->`);
    expect(metaToEnd(withLayout)).toBe(`${BODY()}\n\n${REFS}\n\n<!-- simplesaurus:layout a4 -->\n\n${A_NEW()}\n\n${B_NEW()}\n`);
  });

  it("an old figure that had lost its caption keeps its details, numberless", () => {
    const md = `# Doc\n\n![x](${IMG})\n\n${A_OLD}\n`;
    const saved = metaToEnd(md);
    expect(saved).toBe(`# Doc\n\n![x](${IMG})\n\n${A_NEW("00000000")}\n`);
    expect(readFigures(saved).orphans.map((o) => o.id)).toEqual(["fig-a"]);
    // Never tied to a caption by place: it has none.
    expect(figuresIn(`${saved.replace(`![x](${IMG})`, `![x](${IMG})\n\n*Figure 1.* Something.`)}`)).toEqual([]);
  });

  it("renumbers when figures move, and the details follow the figures' order", () => {
    const art = `${ART}\n\n*Figure 2.* Timings.`;
    const moved = NEW.replace(`\n\n${art}`, "").replace(`![First]`, `${art}\n\n![First]`);
    const saved = renumberFigures(metaToEnd(moved));
    expect(saved).toContain("As [Figure 1](#fig-b) shows, and [Figure 2](#fig-a).");
    expect(saved).toContain("*Figure 1.* Timings.");
    expect(saved).toContain("*Figure 2.* First.");
    expect(saved.trimEnd().endsWith(`${B_NEW()}\n\n${A_NEW()}`)).toBe(true);
  });

  it("a figure added or deleted renumbers the rest", () => {
    const added = renumberFigures(metaToEnd(NEW.replace("# Doc\n\n", `# Doc\n\n${fig("fig-c", "Zeroth")}\n\n`)));
    expect(figuresIn(added).map((f) => [f.id, f.number])).toEqual([["fig-c", 1], ["fig-a", 2], ["fig-b", 3]]);
    expect(added).toContain("As [Figure 3](#fig-b) shows, and [Figure 2](#fig-a).");
    // Deleted in Simplesaurus (the command): the caption and its details go.
    const cut = NEW.replace(`![First](${IMG})\n\n*Figure 1.* ${CAP_A}\n\n`, "");
    const after = renumberFigures(metaToEnd(dropDeletedFigures(NEW, cut)));
    expect(after).not.toContain("fig-a ");
    expect(after).toContain("As [Figure 1](#fig-b) shows, and [Figure ?](#fig-a).");
    // Changed elsewhere, the same text keeps its details (never lost).
    expect(readFigures(metaToEnd(cut)).orphans.map((o) => o.id)).toEqual(["fig-a"]);
  });

  it("a caption edited in another editor, in its place: still tied, and its key is updated on save", () => {
    const edited = NEW.replace("*Figure 2.* Timings.", "*Figure 2.* How long each step takes.");
    expect(figuresIn(edited).map((f) => f.id)).toEqual(["fig-a", "fig-b"]);
    const saved = metaToEnd(edited);
    expect(saved).toContain(B_NEW(key("How long each step takes.")));
    // Both captions changed, still in place beside their pictures.
    const both = edited.replace("*Figure 1.* First.", "*Figure 1.* The first one.");
    expect(figuresIn(both).map((f) => [f.id, f.number])).toEqual([["fig-a", 1], ["fig-b", 2]]);
  });

  it("a caption changed elsewhere that can't be told apart loses its number, never gets another's details", () => {
    const two = renumberFigures(metaToEnd(doc(`${fig("fig-a", "First")}\n\n${fig("fig-b", "Second").replace(/a\.png/g, "b.png")}`)));
    expect(figuresIn(two).map((f) => f.id)).toEqual(["fig-a", "fig-b"]);
    const [a, b] = two.split(/\n\n(?=!\[)/).slice(1).map((p) => p.split("\n\n").slice(0, 2).join("\n\n"));
    // Swapped and both captions rewritten: each beside the other's image.
    const swapped = two.replace(`${a}\n\n${b}`, `${b.replace("* Second", "* Deuxième")}\n\n${a.replace("* First", "* Premier")}`);
    const r = readFigures(swapped);
    expect(r.figures).toEqual([]);
    expect(r.orphans.map((o) => o.id)).toEqual(["fig-a", "fig-b"]);
    // Kept through a save, reported by check, and tied again by hand.
    const saved = renumberFigures(metaToEnd(swapped));
    expect(readFigures(saved).orphans.map((o) => o.id)).toEqual(["fig-a", "fig-b"]);
    expect(figureProblems(saved).filter((p) => p.includes("lost its caption"))).toHaveLength(2);
    const fixed = renumberFigures(metaToEnd(tieFigure(tieFigure(saved, "fig-a", "premier")!, "fig-b", "deuxième")!));
    expect(figuresIn(fixed).map((f) => [f.id, f.number])).toEqual([["fig-b", 1], ["fig-a", 2]]);
    expect(figureProblems(fixed)).toEqual([]);
    expect(tieFigure(fixed, "fig-a", "premier")).toBeNull();
    // A caption swapped but not changed is found by its key.
    const plainSwap = two.replace(`${a}\n\n${b}`, `${b}\n\n${a}`);
    expect(figuresIn(plainSwap).map((f) => f.id)).toEqual(["fig-b", "fig-a"]);
  });

  it("a new caption added elsewhere beside an edited one: the edited one isn't guessed", () => {
    const edited = NEW.replace("*Figure 2.* Timings.", `*Figure 2.* Changed.\n\n${ART}\n\n*Figure 3.* Another, by hand.`);
    expect(figuresIn(edited).map((f) => f.id)).toEqual(["fig-a"]);
    expect(readFigures(metaToEnd(edited)).orphans.map((o) => o.id)).toEqual(["fig-b"]);
  });

  it("a stale copy of a figure's details (both sides of a merge kept the line) goes on save", () => {
    const merged = NEW.replace(A_NEW(), `${A_NEW()}\n\n${A_NEW("0badc0de")}`);
    expect(metaToEnd(merged)).toBe(NEW);
    // Different details under the same id are kept, untied.
    const other = NEW.replace(A_NEW(), `${A_NEW()}\n\n${A_NEW("0badc0de").replace("source=valkey", "source=other")}`);
    expect(readFigures(metaToEnd(other)).orphans.map((o) => o.source)).toEqual(["other"]);
  });

  it("details inside a code block are an example, not a figure", () => {
    const md = `# Doc\n\n\`\`\`markdown\n*Figure 1.* X.\n\n${A_NEW(key("X."))}\n\`\`\`\n`;
    expect(readFigures(md).entries).toEqual([]);
    expect(figuresToEnd(md)).toBe(md);
  });

  it("export leaves out the details in either form", () => {
    for (const md of [OLD, NEW]) {
      const out = cleanMarkdown(md);
      expect(out).not.toMatch(/simplesaurus:figure|<!--fig:/);
      expect(out).toContain("*Figure 2.* Timings.\n\n[^valkey]:");
    }
  });

  it("diagram figures: drawing, caption, details at the end", () => {
    const md = `# Doc\n\n${ART}\n\n${diagramCaption("fig-b", "Timings")}\n`;
    expect(md).toContain(B_NEW());
    expect(renumberFigures(metaToEnd(md))).toBe(`# Doc\n\n${ART}\n\n*Figure 1.* Timings.\n\n${B_NEW()}\n`);
  });
});

describe("Pandoc and Quarto figures", () => {
  it("an image with {#fig-id}, a drawing in a div, references as @fig-id", () => {
    const out = cleanMarkdown(pandocFigures(NEW));
    expect(out).toBe(
      `# Doc\n\nAs @fig-b shows, and @fig-a.\n\n![First. From *Valkey 8.0 performance*, [^valkey].](${IMG}){#fig-a}\n\n::: {#fig-b}\n\n${ART}\n\nTimings.\n\n:::\n\n${REFS}\n`,
    );
    // The old form too, and ids get the prefix Quarto needs.
    expect(cleanMarkdown(pandocFigures(figuresToEnd(OLD)))).toBe(out);
    expect(pandocFigures(NEW.replace(/fig-b/g, "timing"))).toContain("::: {#fig-timing}");
  });
});

// ------------------------------------------- the editor, as the app has it
import { metaHide } from "../src/meta-blocks";
import { setDiagramCaption } from "../src/diagrams/plugin";
import { obsidianStringify } from "../src/obsidian";
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import * as Y from "yjs";

/** Open a file as the app does (forEditor), save as it does (metaToEnd). */
async function app(fileText: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => { ctx.set(rootCtx, root); ctx.set(defaultValueCtx, forEditor(fileText)); c = ctx; })
    .config(obsidianStringify)
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(metaHide).use(figurePlugin)
    .create();
  await new Promise((r) => setTimeout(r, 10));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, root, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

describe("figure details in the editor", () => {
  it("an old file opens with its figures and saves in the new form; a new one round-trips", async () => {
    const old = await app(OLD);
    expect(figuresOf(old.view.state.doc).map((f) => [f.id, f.number, f.caption])).toEqual([["fig-a", 1, "First. From Valkey 8.0 performance, ."], ["fig-b", 2, "Timings."]]);
    expect(old.file()).toBe(NEW);
    expect(old.root.querySelectorAll(".simplesaurus-meta")).toHaveLength(2);
    expect(old.root.querySelectorAll(".figure-caption")).toHaveLength(2);
    expect((await app(NEW)).file()).toBe(NEW);
  });

  it("keeps the key in step as the caption is typed", async () => {
    const { view, file } = await app(NEW);
    const f = figuresOf(view.state.doc).find((x) => x.id === "fig-b")!;
    const end = f.captionPos + view.state.doc.nodeAt(f.captionPos)!.nodeSize - 1;
    view.dispatch(view.state.tr.insertText(" In milliseconds", end - 1));
    expect(figuresOf(view.state.doc).map((x) => x.id)).toEqual(["fig-a", "fig-b"]);
    expect(file()).toContain(B_NEW(key("Timings In milliseconds.")));
    expect(file()).toContain("*Figure 2.* Timings In milliseconds.");
    // Opened again, it is the same figure.
    const again = await app(file());
    expect(figuresOf(again.view.state.doc).map((x) => x.id)).toEqual(["fig-a", "fig-b"]);
  });

  it("deleting a figure deletes its details, and the rest renumber", async () => {
    const { view, file } = await app(NEW);
    const a = figuresOf(view.state.doc)[0];
    const cap = view.state.doc.nodeAt(a.captionPos)!;
    view.dispatch(view.state.tr.delete(a.imagePos!, a.captionPos + cap.nodeSize));
    expect(file()).not.toContain("fig-a ");
    expect(file()).toContain("As [Figure 1](#fig-b) shows, and [Figure ?](#fig-a).");
    expect(file()).toContain("*Figure 1.* Timings.");
  });

  it("moving a figure renumbers it", async () => {
    const { view, file } = await app(NEW);
    const b = figuresOf(view.state.doc)[1];
    const end = b.captionPos + view.state.doc.nodeAt(b.captionPos)!.nodeSize;
    const slice = view.state.doc.slice(b.imagePos!, end);
    const a = figuresOf(view.state.doc)[0];
    view.dispatch(view.state.tr.delete(b.imagePos!, end).insert(a.imagePos!, slice.content));
    expect(file()).toContain("As [Figure 1](#fig-b) shows, and [Figure 2](#fig-a).");
    expect(file().trimEnd().endsWith(`${B_NEW()}\n\n${A_NEW()}`)).toBe(true);
  });

  it("a figure cut and pasted elsewhere gets its details back", async () => {
    const { view, file } = await app(NEW);
    const b = figuresOf(view.state.doc)[1];
    const end = b.captionPos + view.state.doc.nodeAt(b.captionPos)!.nodeSize;
    const slice = view.state.doc.slice(b.imagePos!, end);
    view.dispatch(view.state.tr.delete(b.imagePos!, end));
    expect(file()).not.toContain("fig-b ");
    view.dispatch(view.state.tr.insert(figuresOf(view.state.doc)[0].imagePos!, slice.content));
    expect(file()).toContain("As [Figure 1](#fig-b) shows, and [Figure 2](#fig-a).");
    expect(figuresOf(view.state.doc).map((x) => x.id)).toEqual(["fig-b", "fig-a"]);
  });

  it("a diagram's caption set, changed and removed in its dialog", async () => {
    const { view, file } = await app(`# Doc\n\nSee [[fig:fig-steps]].\n\n${ART}\n`);
    let block = 0;
    view.state.doc.forEach((n, pos) => { if (n.type.name === "code_block") block = pos; });
    setDiagramCaption(view, block, "Steps");
    expect(file()).toBe(`# Doc\n\nSee [[fig:fig-steps]].\n\n${ART}\n\n*Figure 1.* Steps.\n\n<!-- simplesaurus:figure fig-steps ${key("Steps.")} diagram -->\n`);
    setDiagramCaption(view, block, "Every step");
    expect(file()).toContain(`*Figure 1.* Every step.\n\n<!-- simplesaurus:figure fig-steps ${key("Every step.")} diagram -->`);
    setDiagramCaption(view, block, "");
    expect(file()).toBe(`# Doc\n\nSee [[fig:fig-steps]].\n\n${ART}\n`);
  });

  it("a caption edited elsewhere opens tied, if it's in its place", async () => {
    const { view, file } = await app(NEW.replace("*Figure 2.* Timings.", "*Figure 2.* Durations."));
    expect(figuresOf(view.state.doc).map((x) => x.id)).toEqual(["fig-a", "fig-b"]);
    expect(file()).toContain(B_NEW(key("Durations.")));
  });

  it("goes through a live room: the room carries the details, and an edit's new key", async () => {
    const first = await app(NEW);
    const room = new Y.Doc();
    prosemirrorToYXmlFragment(first.view.state.doc, room.getXmlFragment("prosemirror"));
    const joiner = await app(NEW);
    const take = () => {
      const roomDoc = yXmlFragmentToProseMirrorRootNode(room.getXmlFragment("prosemirror"), joiner.view.state.schema);
      joiner.view.dispatch(joiner.view.state.tr.replaceWith(0, joiner.view.state.doc.content.size, roomDoc.content));
    };
    take();
    // (The narrative mark on a citation doesn't go through Yjs: not figures'.)
    const same = (t: string) => t.replace(/<!--cite: narrative-->/g, "");
    expect(same(joiner.file())).toBe(same(NEW));
    expect(figuresOf(joiner.view.state.doc).map((x) => x.id)).toEqual(["fig-a", "fig-b"]);
    const f = figuresOf(first.view.state.doc)[1];
    first.view.dispatch(first.view.state.tr.insertText(" Measured", f.captionPos + first.view.state.doc.nodeAt(f.captionPos)!.nodeSize - 2));
    prosemirrorToYXmlFragment(first.view.state.doc, room.getXmlFragment("prosemirror"));
    take();
    expect(same(joiner.file())).toBe(same(first.file()));
    expect(joiner.file()).toContain(B_NEW(key("Timings Measured.")));
  });
});
