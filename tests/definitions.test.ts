// A source entry left in the middle of a file goes to the end with the
// others (format/definitions.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { citedAgain, definitionsToEnd } from "../src/format/definitions";
import { forEditor, metaToEnd } from "../src/format/meta";

describe("a source entry in the middle of a file", () => {
  it("goes to the end, before the entries and hidden blocks already there", () => {
    const md = "# T\n\nOne.[^a]\n\n[^a]: First source.\n\nTwo.[^b]\n\n[^b]: Second.\n\n<!-- simplesaurus:layout a4 -->\n";
    expect(definitionsToEnd(md)).toBe("# T\n\nOne.[^a]\n\nTwo.[^b]\n\n[^a]: First source.\n\n[^b]: Second.\n\n<!-- simplesaurus:layout a4 -->\n");
  });

  it("takes its indented paragraphs with it", () => {
    const md = "One.[^a]\n\n[^a]: First.\n\n    More of it.\n\nTwo.\n";
    expect(definitionsToEnd(md)).toBe("One.[^a]\n\nTwo.\n\n[^a]: First.\n\n    More of it.\n");
  });

  it("is left alone in a code block, and when nothing comes after it", () => {
    for (const md of ["Text.\n\n```\n[^a]: not an entry\n```\n\nMore.\n", "Text.[^a]\n\n[^a]: Entry.\n", "Text.[^a]\n\n[^a]: Entry.\n\n[link]: https://example.com\n", "No entries.\n"]) expect(definitionsToEnd(md)).toBe(md);
  });

  it("stays put when something else is straight under it, and after one-line maths", () => {
    const list = "One.[^a]\n\n[^a]: First.\n- an item\n\nTwo.\n";
    expect(definitionsToEnd(list)).toBe(list);
    expect(definitionsToEnd("$$x^2$$\n\n[^a]: First.\n\nTwo.[^a]\n")).toBe("$$x^2$$\n\nTwo.[^a]\n\n[^a]: First.\n");
  });

  it("is moved by a save and when the file is read for the editor", () => {
    const md = "One.[^a]\n\n[^a]: First.\n\nTwo.\n";
    expect(metaToEnd(md)).toBe("One.[^a]\n\nTwo.\n\n[^a]: First.\n");
    expect(forEditor(md)).toBe("One.[^a]\n\nTwo.\n\n[^a]: First.\n");
  });

  it("law: moving is done once, and loses no line", () => {
    const block = fc.constantFrom("Text here.", "[^a]: An entry.", "[^b]: Another\nover two lines.", "    indented", "## Heading", "```\n[^c]: code\n```", "<!-- hidden -->", "- item", "[x]: https://example.com");
    fc.assert(
      fc.property(fc.array(block, { maxLength: 12 }), fc.constantFrom("\n\n", "\n\n\n"), (bs, gap) => {
        const md = bs.join(gap) + "\n";
        const once = definitionsToEnd(md);
        expect(definitionsToEnd(once)).toBe(once);
        const lines = (t: string) => t.split("\n").filter((l) => l.trim()).sort();
        expect(lines(once)).toEqual(lines(md));
      }),
    );
  });

  it("makes an escaped citation marker a citation again when its entry is in the document, and leaves the rest", () => {
    const md = ["Drafted here\\[^ai-1] and `\\[^ai-1]` in code, \\[^none] too.", "", "```", "\\[^ai-1]", "```", "", "    \\[^ai-1] indented", "", "[^ai-1]: Anthropic (2026)."].join("\n");
    const out = citedAgain(md);
    expect(out.split("\n")[0]).toBe("Drafted here[^ai-1] and `\\[^ai-1]` in code, \\[^none] too.");
    expect(out.split("\n").slice(1)).toEqual(md.split("\n").slice(1));
    expect(citedAgain(out)).toBe(out);
    expect(citedAgain("No entry \\[^x] here.")).toBe("No entry \\[^x] here.");
  });
});
