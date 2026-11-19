import { describe, expect, it } from "vitest";
import { sourceIdentity } from "../src/citestyle";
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
});
