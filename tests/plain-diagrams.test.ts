import { describe, expect, it } from "vitest";
import { plainArt, plainDiagrams } from "../src/diagrams/ascii";
import { KINDS, render } from "../src/diagrams/render";

describe("diagrams in plain characters", () => {
  it("keeps every column where it was, for every kind of diagram", () => {
    for (const k of KINDS) {
      const art = render(k.kind, k.example);
      const plain = plainArt(art);
      expect(plain.split("\n").map((l) => [...l].length)).toEqual(art.split("\n").map((l) => [...l].length));
      expect(plain).not.toMatch(/[─│┌┐└┘├┤┬┴┼▶◀▼▲╌█]/);
    }
  });

  it("draws a sequence diagram with rounded boxes and arrows that touch their lifelines, and leaves labels alone", () => {
    const plain = plainArt(render("sequence", "Ann -> Café: hello"));
    expect(plain).toContain("| Ann |");
    expect(plain).toContain("Café");
    expect(plain).toMatch(/^\.-+\.\s+\.-+\.$/m);
    expect(plain).toMatch(/\|-+>\|/);
    expect(plain).not.toContain("+");
  });

  it("changes text and untagged code blocks only, pairing fences line by line", () => {
    const md = "```python\nx = '│'\n```\n\n```text\n┌─┐\n└─┘\n```\n\n```\n├── a\n```\n\nA │ in prose.\n";
    expect(plainDiagrams(md)).toBe("```python\nx = '│'\n```\n\n```text\n.-.\n'-'\n```\n\n```\n|-- a\n```\n\nA │ in prose.\n");
  });
});

describe("line charts in plain characters", () => {
  it("leave nothing outside ASCII but the labels", async () => {
    const { lineChart } = await import("../src/diagrams/charts");
    expect(plainArt(lineChart("x: 1, 2, 3\nA: 1, 3, 2"))).not.toMatch(/[^\x00-\x7F]/);
  });
});
