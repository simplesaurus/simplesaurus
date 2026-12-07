import { describe, expect, it } from "vitest";
import { isDocHref, linkTo, searchTargets, shownAs, wikilinksIn } from "../src/doc-links";

describe("links to other documents", () => {
  it("finds wikilinks, whatever punctuation the name has", () => {
    const text = "See [[Proving it works: options, trust and value]] and [[notes#Costs|the costs]].";
    expect(wikilinksIn(text).map(([a, b, link]) => [text.slice(a, b), link])).toEqual([
      ["[[Proving it works: options, trust and value]]", "Proving it works: options, trust and value"],
      ["[[notes#Costs|the costs]]", "notes#Costs|the costs"],
    ]);
  });

  it("leaves the placeholders for numbers, and embedded pictures, alone", () => {
    expect(wikilinksIn("[[fig:chart]] [[sec:Goals]] [[tbl:t1]] [[eq:e]] [[thm:x]] ![[chart.png]]")).toEqual([]);
    expect(wikilinksIn("![[Note]] [[v1.2 plan]]").map((l) => l[2])).toEqual(["Note", "v1.2 plan"]);
  });

  it("shows a link's alias, else its name", () => {
    expect(shownAs("folder/Name|shown")).toBe("shown");
    expect(shownAs("Name")).toBe("Name");
  });

  it("tells a Markdown link to a document from a web address or a heading", () => {
    expect(isDocHref("../plan.md")).toBe(true);
    expect(isDocHref("work/notes.md#costs")).toBe(true);
    expect(isDocHref("https://example.com/plan.md")).toBe(false);
    expect(isDocHref("#costs")).toBe(false);
    expect(isDocHref("picture.png")).toBe(false);
  });

  const docs = [
    { id: "work/proving-it-works-options-an.md", title: "Proving it works: options, and more", modified: 3 },
    { id: "plan.md", title: "Plan", modified: 5 },
    { id: "a/notes.md", title: "Notes on proof", modified: 1 },
    { id: "b/notes.md", title: "Notes [draft] | two", modified: 2 },
  ];

  it("offers documents by title as it is typed, the latest changed with nothing typed", () => {
    expect(searchTargets(docs, "").map((d) => d.id)).toEqual(["plan.md", "work/proving-it-works-options-an.md", "b/notes.md", "a/notes.md"]);
    expect(searchTargets(docs, "pro").map((d) => d.id)).toEqual(["work/proving-it-works-options-an.md", "a/notes.md"]);
    expect(searchTargets(docs, "OPTIONS").map((d) => d.id)).toEqual(["work/proving-it-works-options-an.md"]);
    expect(searchTargets(docs, "zebra")).toEqual([]);
  });

  it("writes a link by file name, showing the title, so a new title doesn't break it", () => {
    expect(linkTo(docs[0]!, docs)).toBe("[[proving-it-works-options-an|Proving it works: options, and more]]");
    expect(linkTo(docs[1]!, docs)).toBe("[[plan]]");
    // Two files of one name: by path. A title's brackets and bars can't be in a link.
    expect(linkTo(docs[2]!, docs)).toBe("[[a/notes|Notes on proof]]");
    expect(linkTo(docs[3]!, docs)).toBe("[[b/notes|Notes draft two]]");
    for (const d of docs) expect(wikilinksIn(linkTo(d, docs))).toHaveLength(1);
  });
});
