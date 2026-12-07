import { describe, expect, it } from "vitest";
import { isDocHref, shownAs, wikilinksIn } from "../src/doc-links";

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
});
