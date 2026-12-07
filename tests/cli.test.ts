// @vitest-environment jsdom
import { reviewIn, reviewOut } from "../src/review/file-form";
// What the `simplesaurus` command writes must be exactly what the app writes:
// load it in the app's editor and check every feature is recognised and the
// file comes back unchanged.
import { metaToEnd } from "../src/format/meta";
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import type { Ctx } from "@milkdown/kit/ctx";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { reviewSchema, collectItems } from "../src/review/model";
import { reviewPlugin, fileMarkdown } from "../src/review/plugin";
import { diagrams, findLinks } from "../src/diagrams/plugin";
import { archivePlugin, readArchive } from "../src/archive-store";
import {
  addNote, appendBlock, citeAfter, citedKey, replaceText, diagramBlock, entryText, exportMarkdown, freeKey, freeName, nameOnSave, keyForUrl,
  setArchive, setEntry, slugify, suggestEdit, suggestInsert, titleOf, headings, outline, readSection, writeSection,
} from "../cli/core";

async function openInApp(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  let c!: Ctx;
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
      c = ctx;
    })
    .use(commonmark).use(gfm).use(reviewSchema).use(reviewPlugin()).use(diagrams(() => {})).use(archivePlugin(() => {}))
    .create();
  await new Promise((r) => setTimeout(r));
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { view, file: () => metaToEnd(fileMarkdown(c, view.state.doc)) };
}

function agentDocument() {
  let md = "# Spike: queue choice\n\nValkey is fast and cheap. Redis needs a licence.\n";
  md = appendBlock(md, "## Architecture");
  md = appendBlock(md, diagramBlock("flow", "Client -> API\nAPI -> Queue: enqueue").markdown);
  md = setEntry(md, "valkey", entryText({ title: "Valkey docs", authors: ["Linux Foundation"], date: "2024", url: "https://valkey.io" }, "16 Nov 2026"));
  md = citeAfter(md, "fast and cheap", "valkey");
  md = addNote(md, "Redis needs a licence", "check the 2024 terms");
  md = suggestEdit(md, "fast and cheap", "fast and free");
  md = suggestInsert(md, "## Architecture", " (proposed)");
  md = setArchive(md, "https://valkey.io", "https://web.archive.org/web/20261116/https://valkey.io");
  return md;
}

describe("documents written by the command open in the app with every feature", () => {
  it("diagram, citation, note, suggestions and archived link are all recognised", async () => {
    const md = agentDocument();
    const { view } = await openInApp(md);
    expect(findLinks(view.state.doc)).toMatchObject([{ kind: "flow", handEdited: false }]);
    const items = collectItems(view.state.doc);
    expect(items.filter((i) => i.kind === "note")).toMatchObject([{ text: "check the 2024 terms", quote: "Redis needs a licence" }]);
    expect(items.filter((i) => i.kind === "suggestion").map((i) => (i.kind === "suggestion" ? [i.deleted, i.added] : null))).toEqual([
      ["cheap", "free"],
      ["", " (proposed)"],
    ]);
    expect(view.dom.querySelector("sup[data-type=footnote_reference]")).not.toBeNull();
    expect(readArchive(view.state.doc).map.get("https://valkey.io")).toContain("web.archive.org");
  });

  it("and the app saves it back unchanged", async () => {
    const md = agentDocument();
    const { file } = await openInApp(md);
    // In the file form (suggestions and notes as quotes, review/file-form.ts), which reads back as it was.
    expect(file().trim()).toBe(reviewOut(md).trim());
    expect(reviewIn(file()).trim()).toBe(md.trim());
  });

  it("export gives clean Markdown with in-text citations and no metadata", () => {
    const out = exportMarkdown(agentDocument(), "apa");
    expect(out).toContain("Valkey is fast and cheap (Linux Foundation, 2024)[^valkey].");
    expect(out).not.toContain("<!--");
    expect(out).toContain("```text\n┌");
  });
});

describe("where citation markers go", () => {
  it("before closing punctuation, however the anchor ends", () => {
    expect(citeAfter("It is the better choice. Next.", "the better choice.", "a")).toBe("It is the better choice[^a]. Next.");
    expect(citeAfter("It is the better choice. Next.", "the better choice", "a")).toBe("It is the better choice[^a]. Next.");
  });
  it("after markers already there, so several sources sit together", () => {
    expect(citeAfter("A claim[^a]. Next.", "A claim", "b")).toBe("A claim[^a][^b]. Next.");
  });
  it("anchors may include inline code, but not start or end inside it", () => {
    const md = "The default mode (`journal_mode=DELETE`) blocks readers.";
    expect(citeAfter(md, "The default mode (`journal_mode=DELETE`)", "w")).toBe("The default mode (`journal_mode=DELETE`)[^w] blocks readers.");
    expect(() => citeAfter(md, "mode (`journal", "w")).toThrow(/Couldn't find/);
  });
});

describe("replacing wording", () => {
  it("changes the text, keeps the markers, and refuses an ambiguous match", () => {
    expect(replaceText("WAL is fast[^w]. Done.", "WAL is fast", "WAL is usually faster")).toBe("WAL is usually faster[^w]. Done.");
    expect(() => replaceText("a cat and a cat", "a cat", "a dog")).toThrow(/more than once/);
  });
});

describe("citing a source twice", () => {
  it("finds the entry that already cites it, however the URL is written", () => {
    const md = "Text[^s].\n\n[^s]: SQLite (n.d.). *When to use*. <https://www.sqlite.org/whentouse.html> (accessed 17 Nov 2026)\n";
    expect(citedKey(md, "https://sqlite.org/whentouse.html")).toBe("s");
    expect(citedKey(md, "http://www.sqlite.org/whentouse.html/")).toBe("s");
    expect(citedKey(md, "https://sqlite.org/other.html")).toBeNull();
  });
});

describe("appending", () => {
  it("adds above the bibliography, which stays at the end", () => {
    const md = "# T\n\nText[^a].\n\n[^a]: Source A.\n\n[^b]: Source B.\n";
    expect(appendBlock(md, "## More")).toBe("# T\n\nText[^a].\n\n## More\n\n[^a]: Source A.\n\n[^b]: Source B.\n");
    expect(appendBlock("# T\n\nText.\n", "More.")).toBe("# T\n\nText.\n\nMore.\n");
  });
});

describe("naming, as the app does it", () => {
  it("titles, slugs and free names", () => {
    expect(titleOf("intro\n\n# Spike: Redis\n")).toBe("Spike: Redis");
    expect(slugify("Spike: Redis vs. Valkey!")).toBe("spike-redis-vs-valkey");
    // As Rust's is_alphanumeric: vowel signs stay, a virama splits.
    expect(slugify("हिन्दी नोट्स")).toBe("हिन-दी-नोट-स");
    expect(slugify("Ⓐ test")).toBe("ⓐ-test");
    expect(freeName(new Set(["a.md", "a-2.md"]), "a")).toBe("a-3.md");
    // A name made from the title follows a new title; a name its owner
    // gave (a note from Obsidian, a file renamed by hand) stays.
    expect(nameOnSave(new Set(["plan.md"]), "Plan B", "plan.md", "Plan")).toBe("plan-b.md");
    expect(nameOnSave(new Set(["plan-2.md", "plan.md"]), "Plan B", "plan-2.md", "Plan")).toBe("plan-b.md");
    expect(nameOnSave(new Set(["untitled.md"]), "Plan", "untitled.md", null)).toBe("plan.md");
    expect(nameOnSave(new Set(["Meeting Notes.md"]), "Plan", "Meeting Notes.md", "Meeting Notes")).toBe("Meeting Notes.md");
    expect(nameOnSave(new Set(["2026-12-07.md"]), "Monday", "2026-12-07.md", null)).toBe("2026-12-07.md");
    expect(nameOnSave(new Set(["plan-final.md"]), "Plan B", "plan-final.md", "Plan")).toBe("plan-final.md");
    expect(nameOnSave(new Set(["notes-2024.md"]), "Notes", "notes-2024.md", "Notes")).toBe("notes-2024.md");
    expect(freeName(new Set(["a.md"]), "a", "a.md")).toBe("a.md");
    expect(keyForUrl("https://valkey.io/docs")).toBe("valkey-docs");
    expect(freeKey("x[^valkey-docs] y", "valkey-docs")).toBe("valkey-docs-2");
  });

  it("refuses to touch code or comments when finding text", () => {
    expect(() => addNote("Text `secret` here", "secret", "x")).toThrow(/Couldn't find/);
    const md = addNote("```\nsecret\n```\n\nsecret in prose", "secret", "x");
    expect(md).toContain("<!--note: x-->secret<!--/note--> in prose");
  });

  it("markers at the start of a line get the invisible U+200B, as in the app", () => {
    expect(addNote("Start here.", "Start", "n")).toBe("​<!--note: n-->Start<!--/note--> here.");
  });
});

describe("a reference list whose entries are one line apart (as Obsidian and hand-written notes have them)", () => {
  const md = "# Notes\n\n## First\n\nA claim.[^a]\n\n## Last\n\nAnother.[^b]\n\n[^a]: Entry A\n[^b]: Entry B\n";

  it("belongs to no section", () => {
    expect(readSection(md, "Last")).not.toContain("Entry");
    expect(md.slice(headings(md).at(-1)!.end)).toContain("[^a]: Entry A");
  });

  it("is kept when the last section is written again", () => {
    const out = writeSection(md, "Last", "New words.[^b]", "replace");
    expect(out).toContain("New words.[^b]");
    expect(out).toContain("[^a]: Entry A");
    expect(out).toContain("[^b]: Entry B");
  });

  it("stays at the end when text is added", () => {
    const out = appendBlock(md, "A new paragraph.");
    expect(out.indexOf("A new paragraph.")).toBeLessThan(out.indexOf("[^a]: Entry A"));
  });
});

describe("word counts from the command", () => {
  it("count words in any script, as the app's count does (not only Latin letters)", () => {
    expect(outline("# Заголовок\n\nпривет мир\n")).toContain("(2 words)");
    expect(outline("# 見出し\n\n## Part\n\nwell-known don't e.g. three\n")).toContain("Part  (4 words)");
  });
});
