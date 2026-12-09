// The faults the gate's runs of the review laws found, each as the case
// that showed it: written to the file and read back, every mark is what
// it was, and a file reads as it did before any mark.
import { describe, expect, it } from "vitest";
import { addNote, suggestEdit, suggestInsert } from "../cli/core";
import { reviewIn, reviewOut, stripReviewQuotes } from "../src/review/file-form";
import { dec, enc, stripReview } from "../src/review/format";
import { readMeta, writeMeta } from "../src/format/meta";

describe("text in a comment", () => {
  it("comes back as typed, whatever it holds that looks like an escape", () => {
    for (const s of ["&amp;#45;", "&amp;amp;", "&#45;", "a & b &#45; c", "&amp;", "x --", "-&#45;>"]) expect(dec(enc(s))).toBe(s);
  });

  it("in a hidden block too", () => {
    for (const body of ["&amp;#45;", "&amp;amp;", "-->", "-&#45;>", "a &amp; b"]) {
      const md = `# T\n\n${writeMeta("diagram", "flow 0123abcd r1", body)}\n`;
      expect(readMeta(md, "diagram")[0]?.body).toBe(body);
    }
  });

  it("an older file's escapes read as they did", () => {
    expect(dec("a &amp;#45; b -&#45; c&#45;")).toBe("a &#45; b -- c-");
  });
});

describe("a file that ends with a quote", () => {
  it("has the quotes taken out with no blank line left at its end", () => {
    const file = reviewOut(addNote("cache\n", "cache", "Source?"));
    expect(file).toBe("cache\n\n> **Note on “cache”:** Source?\n");
    expect(stripReviewQuotes(file)).toBe("cache\n");
    expect(stripReview(file)).toBe("cache\n");
  });
});

describe("a note on spaces alone", () => {
  it("is kept where it was: inline, as no quote can name it", () => {
    const md = addNote("**a cache**\n", " ", "Source?");
    const file = reviewOut(md);
    expect(file).toBe(md);
    expect(reviewIn(file)).toBe(md);
    expect(stripReview(file)).toBe("**a cache**\n");
  });
});

describe("marks and a line's markup", () => {
  it("a note starting in a heading's # is on its words, and the heading stays one", () => {
    const md = addNote("# cache plan\n\nText.\n", "# cache", "Name?");
    expect(md).toBe("# <!--note: Name?-->cache<!--/note--> plan\n\nText.\n");
    expect(reviewIn(reviewOut(md))).toBe(md);
  });

  it("a note ending in a list item's marker ends with the line before", () => {
    const md = addNote("Steps:\n\n1. one\n2. two\n", "one\n2", "Order?");
    expect(md).toBe("Steps:\n\n1. <!--note: Order?-->one<!--/note-->\n2. two\n");
    expect(reviewIn(reviewOut(md))).toBe(md);
  });

  it("a suggestion that would change the marker is refused, with what to do", () => {
    expect(() => suggestEdit("# cache\n", "# c", "Valkey")).toThrow(/heading, list item or quote.*words after it/);
    expect(() => suggestEdit("- a\n- b\n", "a\n-", "a\n+")).toThrow(/only change words/);
    expect(() => suggestInsert("1. one\n", "1", "0")).toThrow(/only change words/);
  });

  it("a suggestion on the words of a heading or list item is taken as before", () => {
    expect(suggestEdit("# cache plan\n", "# cache", "# Valkey")).toBe("# <!--del-->cache<!--/del--><!--add: Valkey--> plan\n");
    expect(suggestInsert("- one\n- two\n", "- one", " more")).toBe("- one<!--add:  more-->\n- two\n");
  });
});

describe("a note on words that are in the paragraph more than once", () => {
  it("says where they are, and comes back on those words alone", () => {
    const md = addNote("A cache, and the cache we keep.\n", "the cache", "Which?").replace("the cache", "the cache");
    const twice = addNote("A cache, and a cache we keep.\n", "cache we", "Which?").replace("<!--note: Which?-->cache we<!--/note-->", "<!--note: Which?-->cache<!--/note--> we");
    const file = reviewOut(twice);
    expect(file).toBe("A cache, and a cache we keep.\n\n> **Note on “cache” (in “cache we”):** Which?\n");
    expect(reviewIn(file)).toBe(twice);
    expect(reviewIn(reviewOut(md))).toBe(md);
  });
});
