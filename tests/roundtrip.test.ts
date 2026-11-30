// @vitest-environment jsdom
// Files written by Simplesaurus must be ordinary Markdown that other viewers render
// the same way. These tests drive the real editor schema + our plugins and
// check what ends up on disk.

import { metaToEnd } from "../src/format/meta";
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));

import { Editor, rootCtx, defaultValueCtx, editorViewCtx } from "@milkdown/kit/core";
import { commonmark } from "@milkdown/kit/preset/commonmark";
import { gfm } from "@milkdown/kit/preset/gfm";
import { getMarkdown } from "@milkdown/kit/utils";
import type { EditorView } from "@milkdown/kit/prose/view";
import { TextSelection } from "@milkdown/kit/prose/state";
import { emoji } from "../src/emoji";
import { references } from "../src/references";
import { archivePlugin } from "../src/archive-store";
import { citePreview } from "../src/cite-preview";

async function editor(markdown: string) {
  const root = document.createElement("div");
  document.body.append(root);
  const e = await Editor.make()
    .config((ctx) => {
      ctx.set(rootCtx, root);
      ctx.set(defaultValueCtx, markdown);
    })
    .use(commonmark)
    .use(gfm)
    .use(emoji)
    .use(references)
    .use(citePreview)
    .use(archivePlugin(() => {}))
    .create();
  const view = e.action((ctx) => ctx.get(editorViewCtx));
  return { md: () => e.action(getMarkdown()).trim(), view };
}

/** Type text one character at a time, the way the keyboard would. */
function type(view: EditorView, text: string) {
  for (const ch of text) {
    const { from, to } = view.state.selection;
    const handled = view.someProp("handleTextInput", (f) => f(view, from, to, ch, () => view.state.tr));
    if (!handled) view.dispatch(view.state.tr.insertText(ch));
  }
}

function enter(view: EditorView) {
  const { from } = view.state.selection;
  view.dispatch(view.state.tr.split(from));
}

describe("saved markdown is portable", () => {
  it("round-trips a document with footnotes, tables, tasks and emoji unchanged", async () => {
    const doc = [
      "# Spike: caching",
      "",
      "Redis is fast[^redis] and 🔥 popular.",
      "",
      "| Option | Notes |",
      "| ------ | ----- |",
      "| Redis  | ok    |",
      "",
      "* [ ] follow up",
      "",
      "[^redis]: Redis Ltd. (2024). *Redis docs*. <https://redis.io/docs>",
    ].join("\n");
    const once = (await editor(doc)).md();
    const twice = (await editor(once)).md();
    expect(twice).toBe(once); // stable: re-saving never drifts
    expect(once).toContain("fast[^redis]");
    expect(once).toMatch(/^\[\^redis\]: Redis Ltd\./m);
    expect(once).toContain("🔥");
  });
});

describe("emoji", () => {
  it(":fire: becomes the unicode character on the closing colon", async () => {
    const { view, md } = await editor("");
    type(view, "hot :fire: take");
    expect(md()).toBe("hot 🔥 take");
  });

  it("leaves times, ratios and unknown names alone", async () => {
    const { view, md } = await editor("");
    type(view, "at 10:30: ratio 1:2: and :notanemoji:");
    expect(md()).toBe("at 10:30: ratio 1:2: and :notanemoji:");
  });

  it("discord aliases work", async () => {
    const { view, md } = await editor("");
    type(view, ":thumbsup:");
    expect(md()).toBe("👍");
  });
});

describe("citations", () => {
  it("typing [^key] then a [^key]: entry produces standard footnotes", async () => {
    const { view, md } = await editor("");
    type(view, "Valkey forked Redis[^valkey]");
    enter(view);
    type(view, "[^valkey]: Linux Foundation, 2024");
    const out = md();
    expect(out).toContain("Valkey forked Redis[^valkey]");
    expect(out).toMatch(/^\[\^valkey\]: Linux Foundation, 2024$/m);
  });

  it("numbers citations by first use", async () => {
    const { view } = await editor("b[^b] a[^a] b again[^b]\n\n[^a]: A\n\n[^b]: B");
    const ns = [...view.dom.querySelectorAll("sup[data-type=footnote_reference]")].map((s) => s.getAttribute("data-n"));
    expect(ns).toEqual(["1", "2", "1"]);
  });

  it("flags a typed citation that has no entry yet", async () => {
    const { view } = await editor("");
    type(view, "claim[^nope]");
    expect(view.dom.querySelector("sup.missing")).not.toBeNull();
  });

  it("typing [^key]: for a key that already has an entry edits that entry", async () => {
    const { view, md } = await editor("a[^k]\n\n[^k]: Kay");
    // cursor at end of first paragraph -> new paragraph, type the key again
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, view.state.doc.child(0).nodeSize - 1)));
    enter(view);
    type(view, "[^k]: Jones");
    const out = md();
    expect(out.match(/^\[\^k\]:/gm)).toHaveLength(1);
    expect(out).toContain("[^k]: Kay Jones");
  });
});

describe("citation hover preview", () => {
  it("shows the entry with a working link", async () => {
    const { view } = await editor("Fast[^r] and new[^nope].\n\n[^r]: Redis Ltd. (2024). *Redis docs*. https://redis.io/docs");
    vi.useFakeTimers();
    const sup = view.dom.querySelector<HTMLElement>("sup[data-type=footnote_reference]")!;
    const cards = document.querySelectorAll<HTMLElement>(".cite-card");
    const card = cards[cards.length - 1]; // earlier tests' editors left their own
    // Passing over a citation quickly shows nothing...
    sup.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    vi.advanceTimersByTime(200);
    sup.dispatchEvent(new MouseEvent("mouseout", { bubbles: true, relatedTarget: view.dom }));
    vi.advanceTimersByTime(1000);
    expect(card.hidden).toBe(true);
    // ...resting on it does.
    sup.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
    vi.advanceTimersByTime(500);
    vi.useRealTimers();
    expect(card.hidden).toBe(false);
    expect(card.textContent).toContain("Redis docs");
    const link = card.querySelector("a")!;
    expect(link.getAttribute("href")).toBe("https://redis.io/docs");
    expect(card.querySelector("em")?.textContent).toBe("Redis docs");
  });
});

describe("citation styles", () => {
  it("export writes the in-text form in front of each footnote marker", async () => {
    const { withInTextCitations } = await import("../src/references");
    const { view } = await editor("Valkey is fast[^v].\n\n[^v]: Linux Foundation (2024). Valkey.");
    const out = withInTextCitations(view.state.doc, "apa");
    let text = "";
    out.firstChild!.forEach((c) => (text += c.isText ? c.text : `[^${c.attrs.label}]`));
    expect(text).toBe("Valkey is fast (Linux Foundation, 2024)[^v].");
  });
});

describe("archive links", () => {
  it("go to the archived copy, in the text and in entries, with nothing hidden", async () => {
    const { setArchive, removeArchive, readArchive } = await import("../src/archive-store");
    const { view, md } = await editor("See [Valkey](https://valkey.io) docs[^r].\n\n[^r]: Redis Ltd. (2024). <https://redis.io>");
    setArchive(view, "https://valkey.io", "https://web.archive.org/web/20261116044838/https://valkey.io/");
    setArchive(view, "https://redis.io", "https://web.archive.org/web/20261116000000/https://redis.io/");
    const out = metaToEnd(md());
    expect(out).toContain("[Valkey](https://web.archive.org/web/20261116044838/https://valkey.io/)");
    expect(out).toContain("<https://web.archive.org/web/20261116000000/https://redis.io/>");
    expect(out).not.toContain("simplesaurus:archive");
    // Editor: a small icon after each archived link, and a References-style list.
    expect(view.dom.querySelectorAll(".archived-mark")).toHaveLength(2);
    const rows = [...view.dom.querySelectorAll(".archive-row")].map((r) => r.textContent);
    expect(rows[0]).toContain("valkey.io");
    expect(rows[0]).toContain("archived 16 Nov 2026");
    // Back to the current pages.
    removeArchive(view, "https://valkey.io/");
    removeArchive(view, "https://redis.io/");
    expect(readArchive(view.state.doc).pos).toBeNull();
    expect(md()).toContain("[Valkey](https://valkey.io/)");
  });

  it("tidies up the earlier visible format", async () => {
    const { migrateVisibleArchives, readArchive } = await import("../src/archive-store");
    const { view, md } = await editor(
      "Text [Site](https://site.io)[^r].\n\n## Archived links\n\n* [Site](https://site.io) — <https://web.archive.org/web/20261116/https://site.io/> (archived 16 Nov 2026)\n\n" +
        "[^r]: Redis Ltd. (2024). <https://redis.io>. Archived at <https://web.archive.org/web/20261115/https://redis.io>",
    );
    // Opening the document already tidies it; a second pass finds nothing.
    await new Promise((r) => setTimeout(r));
    expect(migrateVisibleArchives(view.state)).toBeNull();
    const out = md();
    expect(out).not.toContain("## Archived links");
    expect(out).not.toContain("Archived at");
    expect(out).toContain("[Site](https://web.archive.org/web/20261116/https://site.io/)");
    expect(new Map(readArchive(view.state.doc).map)).toEqual(new Map([
      ["https://site.io/", "https://web.archive.org/web/20261116/https://site.io/"],
      ["https://redis.io", "https://web.archive.org/web/20261115/https://redis.io"],
    ]));
  });
});

describe("same author, same year, in the app's export", () => {
  it("letters the in-text citations and the reference list alike", async () => {
    const { withInTextCitations } = await import("../src/references");
    const { view } = await editor("One[^b]. Two[^a].\n\n[^a]: Acme (2026). *a.py*.\n\n[^b]: Acme (2026). *b.py*.");
    const out = withInTextCitations(view.state.doc, "apa");
    const texts: string[] = [];
    out.forEach((n) => texts.push(n.textContent));
    expect(texts[0]).toContain("One (Acme, 2026a)");
    expect(texts[0]).toContain("Two (Acme, 2026b)");
    expect(texts.join("\n")).toContain("Acme (2026b). a.py");
    expect(texts.join("\n")).toContain("Acme (2026a). b.py");
  });
});
