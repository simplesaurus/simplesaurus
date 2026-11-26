// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { htmlToMarkdown, wordToMarkdown, importSummary } from "../src/import";
import { markdownToWord } from "../src/word";

describe("Word's HTML as Markdown", () => {
  it("keeps headings, marks, links and lists", () => {
    const md = htmlToMarkdown(
      `<h1>Plan</h1><p>Some <strong>bold </strong>and <em>italic</em> text, a <a href="https://example.org/a b">link</a>.</p>` +
        `<ul><li>One<ul><li>Inner</li></ul></li><li>Two</li></ul><ol><li><p>First</p></li><li>Second</li></ol>`,
    );
    expect(md).toBe(
      "# Plan\n\nSome **bold** and *italic* text, a [link](https://example.org/a%20b).\n\n- One\n  - Inner\n- Two\n\n1. First\n2. Second\n",
    );
  });

  it("escapes what would mean something else, and keeps tables and footnotes", () => {
    const md = htmlToMarkdown(
      `<p># not a heading, a_b and *stars*</p><table><tr><td><p>Name</p></td><td><p>A|B</p></td></tr><tr><td><p>x</p></td><td><p>1</p></td></tr></table>` +
        `<p>Claim.<sup><a href="#footnote-1" id="footnote-ref-1">[1]</a></sup></p><ol><li id="footnote-1"><p> Smith (2024). <a href="#footnote-ref-1">↑</a></p></li></ol>`,
    );
    expect(md).toContain("\\# not a heading, a\\_b and \\*stars\\*");
    expect(md).toContain("| Name | A\\|B |\n| --- | --- |\n| x | 1 |");
    expect(md).toContain("Claim.[^1]");
    expect(md).toMatch(/\[\^1\]: Smith \(2024\)\.\s*\n$/);
  });
});

describe("a Word file", () => {
  it("comes back from Simplesaurus's own Word export much as it went", async () => {
    const source = "# Round trip\n\nA **bold** claim.[^a]\n\n## Points\n\n- One\n- Two\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\n[^a]: Smith (2024).\n";
    const word = await markdownToWord(source, { title: "Round trip", paper: { width: 210, height: 297 } });
    const { markdown, images } = await wordToMarkdown(word, "round-trip.docx");
    expect(images).toEqual([]);
    expect(markdown).toContain("# Round trip");
    expect(markdown).toContain("A **bold** claim.[^1]");
    expect(markdown).toContain("## Points");
    expect(markdown).toContain("- One\n- Two");
    expect(markdown).toMatch(/\| (\*\*)?A(\*\*)? \| (\*\*)?B(\*\*)? \|\n\| --- \| --- \|\n\| 1 \| 2 \|/);
    expect(markdown).toMatch(/\[\^1\]: Smith \(2024\)\./);
  });

  it("is titled by its file when it has no heading", async () => {
    const word = await markdownToWord("Just text.\n", { title: "", paper: { width: 210, height: 297 } });
    expect((await wordToMarkdown(word, "Old minutes.docx")).markdown).toBe("# Old minutes\n\nJust text.\n");
  });
});

it("says what was imported and what Word files lose", () => {
  expect(importSummary({ ids: ["a.md", "b.md"], failed: [], word: true })).toMatch(/^Imported 2 documents\. From Word files, comments/);
  expect(importSummary({ ids: [], failed: [{ name: "x.docx", why: "bad" }], word: true })).toBe("Nothing was imported. x.docx couldn't be imported.");
});
