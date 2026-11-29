// Maths in a Word file (src/word-maths.ts): TeX made into Word's own
// equations, and left as TeX where it uses something that isn't known.
import { describe, expect, it } from "vitest";
import { wordMaths } from "../src/word-maths";
import { markdownToWord } from "../src/word";
import JSZip from "jszip";

/** The file's main part, as Word reads it. */
const xmlOf = async (md: string) => (await JSZip.loadAsync(await markdownToWord(md, { title: "T", paper: { width: 210, height: 297 } }))).file("word/document.xml")!.async("string");

describe("a formula as a Word equation", () => {
  it("understands the usual constructs", () => {
    for (const tex of ["E = mc^2", "\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}", "\\int_0^{\\infty} e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}", "x_i^2 + \\sqrt[3]{y} \\le \\alpha\\beta", "\\left( a + b \\right)^2", "\\sin\\theta \\approx \\theta", "\\text{speed} = \\frac{d}{t}", "|x - 3| < \\varepsilon"]) {
      expect(wordMaths(tex), tex).not.toBeNull();
    }
  });

  it("doesn't guess at what it doesn't know: the TeX is shown instead", () => {
    for (const tex of ["\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}", "\\mycommand{x}", "a & b", "x^", "{unclosed"]) expect(wordMaths(tex), tex).toBeNull();
  });
});

describe("a Word file's text", () => {
  it("draws maths as equations, and leaves prices as prices", async () => {
    const xml = await xmlOf("# T\n\nThe area is $A = \\pi r^2$ and it costs $5 and $10.\n\n$$\n\\frac{a}{b}\n$$\n");
    expect(xml).toContain("<m:oMath>");
    expect(xml).toContain("<m:f>");
    // The dollar rule: a price is text, with its dollar signs.
    expect(xml).toContain("$5 and $10");
    expect(xml).not.toContain("\\pi");
  });

  it("highlights ==text==, and leaves the writer's %%comments%% out", async () => {
    const xml = await xmlOf("# T\n\nSome ==marked words== here.%% a private note %% And `==code==` stays.\n");
    expect(xml).toContain('<w:highlight w:val="yellow"/>');
    expect(xml).toContain("marked words");
    expect(xml).not.toContain("==marked");
    expect(xml).not.toContain("private note");
    expect(xml).toContain("==code==");
  });

  it("sets a table's columns by what they hold, with no heading cut in two", async () => {
    const xml = await xmlOf("# T\n\n| Quarter | A long note about the quarter | N |\n| --- | --- | ---: |\n| Q1 | Something that runs on for a while here | 1 |\n");
    const widths = [...xml.matchAll(/<w:gridCol w:w="(\d+)"\/>/g)].map((m) => Number(m[1]));
    expect(widths).toHaveLength(3);
    expect(widths[1]).toBeGreaterThan(widths[0]);
    expect(widths[0]).toBeGreaterThan(widths[2]);
    // Rules between rows, none between columns.
    expect(xml).toMatch(/<w:insideV w:val="none"/);
  });

  it("an Obsidian callout: its title in bold, never its [!note] marker", async () => {
    const xml = await xmlOf("# T\n\n> [!note] Read this\n> Its body.\n\n> [!tip]\n> No title of its own.\n");
    expect(xml).not.toContain("[!note]");
    expect(xml).not.toContain("[!tip]");
    expect(xml).toMatch(/<w:b\/>[^]*?Read this/);
    expect(xml).toContain("Its body.");
    expect(xml).toContain(">Tip<");
  });

  it("a source cited twice is two footnotes with the same words, never an empty one", async () => {
    const zip = await JSZip.loadAsync(await markdownToWord("# T\n\nOne[^a] two[^b] and the first again[^a].\n\n[^a]: Lovelace, A. (1843).\n\n[^b]: Hopper, G. (1952).\n", { title: "T", paper: { width: 210, height: 297 } }));
    const body = await zip.file("word/document.xml")!.async("string");
    const notes = await zip.file("word/footnotes.xml")!.async("string");
    expect([...body.matchAll(/<w:footnoteReference w:id="(\d+)"\/>/g)].map((m) => m[1])).toEqual(["1", "2", "3"]);
    expect(notes.match(/Lovelace, A\. \(1843\)\./g)).toHaveLength(2);
    expect(notes.match(/Hopper, G\. \(1952\)\./g)).toHaveLength(1);
  });
});
