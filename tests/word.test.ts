import { describe, expect, it } from "vitest";
import { unzipSync, strFromU8 } from "fflate";
import mammoth from "mammoth";
import { markdownToWord, imageInfo } from "../src/word";

// A 2 × 3 red PNG.
const PNG = Uint8Array.from(
  atob("iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEklEQVR4nGP4z8DAwMDAxMDAAAAMAQEB2s6t9AAAAABJRU5ErkJggg=="),
  (c) => c.charCodeAt(0),
);

const MD = `# The report

Some **bold**, *italic*, ~~struck~~ and \`code\`, with [a link](https://example.org) and a citation.[^smith]

## A list

- One
  - One point one
- Two

1. First
2. Second

- [x] Done
- [ ] Not yet

| Name | Count |
| --- | ---: |
| Apples | 3 |

\`\`\`text
┌────┐
│ Hi │
└────┘
\`\`\`

> Quoted.

Maths $x^2$ inline.

![A red square](images/red.png)

[^smith]: Smith, J. (2024). *A book*.
`;

async function build(md = MD, paper = { width: 210, height: 297 }) {
  const bytes = await markdownToWord(md, { title: "The report", paper, image: async (src) => (src === "images/red.png" ? { bytes: PNG } : null) });
  const files = unzipSync(bytes);
  return { bytes, files, xml: (name: string) => strFromU8(files[name]) };
}

describe("Word export", () => {
  it("reads back as the same document", async () => {
    const { bytes } = await build();
    const html = (await mammoth.convertToHtml({ buffer: Buffer.from(bytes) })).value;
    expect(html).toContain("<h1>The report</h1>");
    expect(html).toContain("<h2>A list</h2>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain('<a href="https://example.org">a link</a>');
    expect(html).toMatch(/<ul><li>One<ul><li>One point one<\/li><\/ul><\/li><li>Two<\/li><\/ul>/);
    expect(html).toMatch(/<ol><li>First<\/li><li>Second<\/li><\/ol>/);
    // (Its box in place of a bullet, a tab before its words.)
    expect(html).toMatch(/☑\s+Done/);
    expect(html).not.toMatch(/<li>\s*☑/);
    expect(html).toMatch(/<table>.*Apples.*3.*<\/table>/s);
    expect(html).toContain("│ Hi │");
    expect(html).toContain("Smith, J. (2024).");
    expect(html).toContain('<img alt="A red square" src="data:image/png;base64,');
  });

  it("writes footnotes, the page, and keeps a diagram's spacing", async () => {
    const { xml, files } = await build();
    expect(xml("word/footnotes.xml")).toContain("Smith, J. (2024).");
    expect(xml("word/document.xml")).toMatch(/<w:pgSz w:w="11906" w:h="16838"/);
    // Spaces at the starts of lines matter in a diagram.
    expect(xml("word/document.xml")).toContain('<w:t xml:space="preserve">│ Hi │</w:t>');
    expect(Object.keys(files).some((f) => f.startsWith("word/media/"))).toBe(true);
    expect(xml("docProps/core.xml")).toContain("<dc:title>The report</dc:title>");
  });

  it("turns landscape paper and leaves out an image it can't read", async () => {
    const { xml } = await build("![Gone](images/missing.png)\n", { width: 297, height: 210 });
    expect(xml("word/document.xml")).toMatch(/<w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/);
    expect(xml("word/document.xml")).toContain("[Gone]");
  });

  it("a small drawing by hand is as small in Word as in the app", async () => {
    const bytes = await markdownToWord("```drawing\nname: Box\nsize: 800 x 200\npen blue 5: 300,30 500,170\n```\n", { title: "T", paper: { width: 210, height: 297 } });
    // 400 × 100 pixels, in Word's units.
    expect(strFromU8(unzipSync(bytes)["word/document.xml"]!)).toContain('cx="3810000" cy="952500"');
  });

  it("knows an image's size from its file", () => {
    expect(imageInfo(PNG)).toEqual({ type: "png", width: 2, height: 3 });
    expect(imageInfo(new Uint8Array([1, 2, 3]))).toBeNull();
  });
});
