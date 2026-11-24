// @vitest-environment jsdom
// Obsidian notes opened and saved in Simplesaurus come back as they were:
// front matter (Properties), wikilinks and embeds, callouts. The editor is
// set up as the app sets it up (app.ts): the file goes in through
// forEditor, comes out through fileMarkdown and metaToEnd.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx, remarkStringifyOptionsCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { prosemirrorToYXmlFragment, yXmlFragmentToProseMirrorRootNode } from "y-prosemirror";
import * as Y from "yjs";
import { cleanMarkdown, forEditor, metaToEnd, splitFrontMatter, stripMeta, withoutFrontMatter } from "../src/format/meta";
import { reviewSchema } from "../src/review/model";
import { docFromFile, fileMarkdown, reviewPlugin } from "../src/review/plugin";
import { metaHide } from "../src/meta-blocks";
import { obsidianStringify } from "../src/obsidian";
import { countWords } from "../src/word-count";

async function open(file: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, forEditor(file));
      ctx.update(remarkStringifyOptionsCtx, (o) => ({ ...o, bullet: "-" as const }));
      c = ctx;
    })
    .config(obsidianStringify)
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(metaHide)
    .create();
  await new Promise((r) => setTimeout(r));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, ctx: c, root, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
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

const FRONT = "---\ntags: [a, b]\naliases: [x]\n# a comment, not a heading\n---\n";

describe("front matter", () => {
  it("is kept byte for byte at the top", () => roundTrip(`${FRONT}\n# Title\n\nBody.\n`));

  it("keeps how many blank lines followed it, and odd spacing inside", () =>
    roundTrip("---\ntitle:   Not the title\nlist:\n  - one\n\n  - two\nquote: \"a --> b\"\n---\n# Title\n\nBody.\n"));

  it("on its own, and closed with ...", async () => {
    await roundTrip("---\ntags: [a]\n---\n");
    await roundTrip("---\ntags: [a]\n...\n\nText.\n");
  });

  it("stays at the top with hidden blocks at the end", () =>
    roundTrip(`${FRONT}\n# Title\n\nBody [[Link]].\n\n<!-- simplesaurus:layout a4 -->\n`));

  it("is not in the editor's text: no rule, no setext heading, not counted", async () => {
    const { view, root } = await open(`${FRONT}\n# Title\n\nBody.\n`);
    const top = view.state.doc.firstChild!;
    expect(top.type.name).toBe("heading");
    expect(top.textContent).toBe("Title");
    expect(view.state.doc.textContent).not.toContain("tags");
    expect(countWords(view.state.doc, "numeric" as never).text).toBe(2);
    expect(root.querySelectorAll(".simplesaurus-meta").length).toBe(1);
    // A read-only line at the top says which properties it has.
    expect(root.querySelector(".doc-properties")?.textContent).toBe("Properties: tags, aliases");
  });

  it("is only YAML: a rule at the top followed by a blank line or a sentence is not", async () => {
    expect(splitFrontMatter(`${FRONT}\nText.\n`).front).toBe(FRONT.trimEnd());
    expect(splitFrontMatter("---\n\nText\n\n---\n").front).toBe("");
    expect(splitFrontMatter("---\nJust a paragraph\n---\n").front).toBe("");
  });

  it("goes through a live room once: the room holds it with the document", async () => {
    const file = `${FRONT}\n# Title\n\nShared.\n`;
    const first = await open(file);
    const room = new Y.Doc();
    prosemirrorToYXmlFragment(first.view.state.doc, room.getXmlFragment("prosemirror"));
    // Someone joining with the same file takes the room's document.
    const joiner = await open(file);
    const roomDoc = yXmlFragmentToProseMirrorRootNode(room.getXmlFragment("prosemirror"), joiner.view.state.schema);
    joiner.view.dispatch(joiner.view.state.tr.replaceWith(0, joiner.view.state.doc.content.size, roomDoc.content));
    expect(joiner.file()).toBe(file);
    // A merge's text put back into the editor (replaceText) keeps it once too.
    joiner.view.dispatch(joiner.view.state.tr.replaceWith(0, joiner.view.state.doc.content.size, docFromFile(joiner.ctx, `${FRONT}\n# Title\n\nMerged.\n`).content));
    expect(joiner.file()).toBe(`${FRONT}\n# Title\n\nMerged.\n`);
  });

  it("stays in Markdown export, and out of what has no place for it", () => {
    const file = `${FRONT}\n# Title\n\nBody.\n\n<!-- simplesaurus:layout a4 -->\n`;
    expect(cleanMarkdown(file)).toBe(`${FRONT}\n# Title\n\nBody.\n`);
    expect(cleanMarkdown(forEditor(file))).toBe(`${FRONT}\n# Title\n\nBody.\n`);
    expect(stripMeta(file)).toBe(`${FRONT}\n# Title\n\nBody.\n`);
    expect(withoutFrontMatter(file)).toMatch(/^# Title/);
  });

  it("a blank-line run inside it isn't squeezed when hidden blocks move", () => {
    const front = "---\nnote: |\n  one\n\n\n  two\n---\n";
    expect(metaToEnd(`${front}\n<!-- simplesaurus:layout a4 -->\n\nText.\n`)).toBe(`${front}\nText.\n\n<!-- simplesaurus:layout a4 -->\n`);
  });
});

describe("links to other documents", () => {
  it("an organisation document's reference keeps its relative link, which Obsidian follows", () =>
    roundTrip("We launch in March[^plan].\n\n[^plan]: Lovelace, A. (2025). *Launch plan* [Organisation document]. [Acme/plan.md](../Acme/launch%20plan.md) (version 3f2a1c9)\n"));
});
