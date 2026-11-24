// @vitest-environment jsdom
// Organisation documents as sources: the entry the app and the command
// write for a version of one, read back by the citation window, and the
// list the window offers to pick from.
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { citationNodes, entryFields } from "../src/references";
import { entryMarkdown, sourceInfo } from "../src/citestyle";
import { orgCitation, orgDocChoices, orgText, relativeHref, ORG_KIND } from "../src/org-cite";

const schema = new Schema({
  nodes: { doc: { content: "block+" }, paragraph: { group: "block", content: "inline*" }, footnote_definition: { group: "block", content: "paragraph", attrs: { label: {} } }, text: { group: "inline" } },
  marks: { emphasis: {}, link: { attrs: { href: {} } } },
});
const entry = (c: Parameters<typeof citationNodes>[1]) => schema.nodes.footnote_definition.create({ label: "k" }, schema.nodes.paragraph.create(null, citationNodes(schema, c)));

const version = { id: "Acme/plan.md", commit: "3f2a1c9d0e8b7a6f5e4d3c2b1a0f9e8d7c6b5a49", author: "Ada Lovelace", time: Date.UTC(2025, 5, 1, 12), title: "Launch plan" };

describe("an organisation document's entry", () => {
  it("names the version's author and year, the title, the kind, a relative link and the version", () => {
    const c = orgCitation(version, "Reports/q4.md");
    expect(c.kind).toBe(ORG_KIND);
    expect(entryMarkdown(c)).toBe("Lovelace, A. (2025). *Launch plan* [Organisation document]. [Acme/plan.md](../Acme/plan.md) (version 3f2a1c9)");
    expect(sourceInfo(entryMarkdown(c))).toMatchObject({ names: ["Lovelace"], year: "2025" });
  });

  it("links relative to the citing document, as Obsidian reads it", () => {
    expect(relativeHref("q4.md", "Acme/plan.md")).toBe("Acme/plan.md");
    expect(relativeHref("Acme/notes.md", "Acme/plan.md")).toBe("plan.md");
    expect(relativeHref("Acme/a/b.md", "Acme/plan.md")).toBe("../plan.md");
    expect(relativeHref("Reports/2026/q4.md", "Acme/launch plan.md")).toBe("../../Acme/launch%20plan.md");
  });

  it("is read back by the citation window, so editing it keeps it the same", () => {
    const c = orgCitation(version, "Reports/q4.md");
    const back = entryFields(entry(c))!;
    expect(back).toMatchObject({ kind: ORG_KIND, version: "3f2a1c9", url: "../Acme/plan.md", label: "Acme/plan.md", title: "Launch plan", date: "2025" });
    expect(entry(back).textContent).toBe(entry(c).textContent);
    expect(entryMarkdown(back)).toBe(entryMarkdown(c));
  });

  it("keeps an internal record's kind when edited", () => {
    const c = { authors: [], publisher: "Acme", date: "2026", title: "DM-1: a bug", url: "https://acme.atlassian.net/browse/DM-1", kind: "Jira issue", accessed: "1 Nov 2026", source: "none" as const };
    expect(entry(entryFields(entry(c))!).textContent).toBe(entry(c).textContent);
  });

  it("leaves the hidden blocks, notes and front matter out of the source's text", () => {
    expect(orgText("---\ntags: [a]\n---\n# Plan\n\nText.<!--note: hm-->\n\n<!-- simplesaurus:layout a4 -->\n")).toBe("# Plan\n\nText.");
  });
});

describe("choosing an organisation document in the citation window", () => {
  const docs = [
    { id: "Acme/plan.md", title: "Launch plan", modified: 3 },
    { id: "Mine/diary.md", title: "Diary", modified: 5 },
    { id: "Acme/team/budget.md", title: "Budget 2026", modified: 4 },
    { id: "Reports/q4.md", title: "Q4 report", modified: 6 },
  ];
  it("lists only the organisation's documents, newest first, never the citing one", () => {
    expect(orgDocChoices(docs, "Acme", "", "Reports/q4.md").map((d) => d.id)).toEqual(["Acme/team/budget.md", "Acme/plan.md"]);
    expect(orgDocChoices(docs, "Acme", "", "Acme/plan.md").map((d) => d.id)).toEqual(["Acme/team/budget.md"]);
  });
  it("filters by title or path", () => {
    expect(orgDocChoices(docs, "Acme", "launch", "x.md").map((d) => d.id)).toEqual(["Acme/plan.md"]);
    expect(orgDocChoices(docs, "Acme", "team/", "x.md").map((d) => d.id)).toEqual(["Acme/team/budget.md"]);
  });
});
