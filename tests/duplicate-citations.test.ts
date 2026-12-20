import { describe, expect, it } from "vitest";
import { entryAddresses, entryMarkdown, inText, sourceIdentity, sourceInfo } from "../src/citestyle";
import { checkDocument, citedKey } from "../cli/core";

describe("duplicate citations", () => {
  it("treats the same source written differently as one", () => {
    const same = ["https://www.example.org/post/", "http://example.org/post", "https://example.org/post?utm_source=x", "https://Example.org/post#comments"];
    for (const u of same) expect(sourceIdentity(u), u).toBe(sourceIdentity("https://example.org/post"));
    expect(sourceIdentity("https://doi.org/10.1000/ABC")).toBe(sourceIdentity("10.1000/abc"));
    // Different lines of the same file are different sources.
    expect(sourceIdentity("https://github.com/o/r/blob/abc/a.rs#L1-L5")).not.toBe(sourceIdentity("https://github.com/o/r/blob/abc/a.rs#L9-L12"));
    expect(sourceIdentity("https://example.org/a?page=2")).not.toBe(sourceIdentity("https://example.org/a?page=3"));
  });

  it("finds the existing entry, and check reports a source listed twice", () => {
    const md = "# D\n\nA [^a]. B [^b].\n\n[^a]: X (2020). *T*. <https://www.example.org/post/>\n\n[^b]: X (2020). *T*. <http://example.org/post>\n";
    expect(citedKey(md, "https://example.org/post?utm_medium=email")).toBe("a");
    expect(checkDocument(md).filter((p) => p.kind === "duplicate citation")).toHaveLength(1);
  });

  // A site named by its address ("www.example.org") is a link once the file
  // is saved, in front of the page's own.
  const page = (key: string, path: string) => `[^${key}]: [www.example.org](http://www.example.org) (n.d.). *${key}*. <https://www.example.org/${path}> (accessed 20 Dec 2026)\n`;

  it("tells two pages of a site apart when the site's name became a link", () => {
    const md = `# D\n\nA [^a]. B [^b].\n\n${page("a", "guide/a.html")}\n${page("b", "guide/b.html")}`;
    expect(checkDocument(md).filter((p) => p.kind === "duplicate citation")).toEqual([]);
    expect(citedKey(md, "https://example.org/guide/b.html")).toBe("b");
    expect(citedKey(md, "https://www.example.org")).toBeNull();
    // The same page twice is still found.
    const twice = `# D\n\nA [^a]. B [^b].\n\n${page("a", "guide/a.html")}\n${page("b", "guide/a.html")}`;
    expect(checkDocument(twice).filter((p) => p.kind === "duplicate citation")).toHaveLength(1);
    expect(inText("apa", sourceInfo(page("a", "x").slice(6)), false, "a")).toBe("(example.org, n.d.)");
  });

  it("reads an entry's own address, however it is written", () => {
    expect(entryAddresses("X. *T*. [www.example.org](http://www.example.org)")).toEqual(["http://www.example.org"]);
    expect(entryAddresses("X. *T*. [the page](https://example.org/a_(b)).")).toEqual(["https://example.org/a_(b"]);
    expect(entryAddresses("X. *T*. https://example.org/a.")).toEqual(["https://example.org/a"]);
  });

  it("writes a site named by its address without www., so it never becomes a link", () => {
    const url = "https://www.example.org/guide/a.html";
    const c = { title: "T", authors: [], container: "www.example.org", url, accessed: "1 Jan 2026" };
    expect(entryMarkdown(c)).toBe(`example.org (n.d.). *T*. <${url}> (accessed 1 Jan 2026)`);
    expect(entryMarkdown({ ...c, container: "", authors: ["https://www.example.org/"] })).toContain("example.org (n.d.). *T*.");
  });
});
