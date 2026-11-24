// @vitest-environment jsdom
// Obsidian notes opened and saved in Simplesaurus come back as they were:
// wikilinks and embeds, callouts. The editor is set up as the app sets it
// up (app.ts): the file comes out through fileMarkdown and metaToEnd.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { metaToEnd } from "../src/format/meta";
import { reviewSchema } from "../src/review/model";
import { fileMarkdown, reviewPlugin } from "../src/review/plugin";
import { obsidianStringify } from "../src/obsidian";

async function open(file: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, file);
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const }));
      c = ctx;
    })
    .config(obsidianStringify)
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin())
    .create();
  await new Promise((r) => setTimeout(r));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

/** Opened and saved, twice: the file comes back unchanged. */
async function roundTrip(file: string) {
  const once = (await open(file)).file();
  expect(once).toBe(file);
  expect((await open(once)).file()).toBe(file);
}

describe("wikilinks and embeds", () => {
  it("come back as they were, with aliases, headings and blocks; a lone [ typed as text is still escaped", async () => {
    await roundTrip("See [[Other note]] and [[Folder/Other|shown]] and [[Note#Heading]] and [[Note#^block-id]].\n");
    await roundTrip("A \\[link-like] thing and [[Real]].\n");
  });

  it("embeds keep their !", () => roundTrip("![[Diagram.png]]\n\nText ![[Note#Part|small]] here.\n"));

  it("in lists and tables, where an alias's | stays escaped as Obsidian writes it", () =>
    roundTrip("- [[One]]\n- [ ] see [[Two|2]]\n\n| Note     | Why |\n| -------- | --- |\n| [[X\\|y]] | ok  |\n"));

  it("next to formatting and escapes that still need them", () => roundTrip("**[[Bold]]** and \\*not emphasis\\* and [[a]][[b]].\n"));

  it("figure placeholders keep working", () => roundTrip("As [[fig:fig-latency]] shows.\n"));
});

describe("callouts", () => {
  it("keep their [!type]", () => roundTrip("> [!note] Title\n> Callout body.\n"));

  it("with fold markers and any type", () => roundTrip("> [!tip]- Folded\n> Hidden.\n\n> [!my-type]+\n> Open.\n"));

  it("with nested content", () =>
    roundTrip("> [!warning] Careful\n> First line with [[Link]].\n>\n> - a list with [[Two|2]]\n>\n> > [!quote]\n> > Nested.\n"));
});
