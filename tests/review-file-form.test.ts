// Suggestions and notes written for people (src/review/file-form.ts): a
// quote after the paragraph saying what to change; inside, the comment form.
import { describe, expect, it } from "vitest";
import { reviewIn, reviewOut, staleReviews, stripReviewQuotes } from "../src/review/file-form";
import { stripReview } from "../src/review/format";
import { addNote, suggestEdit, suggestInsert } from "../cli/core";

const P = "# Cache\n\nRedis is fast and cheap. It handles 40k req/s.\n\nNext paragraph.\n";

/** Written out, then read back: the same inline form. */
const roundTrip = (inline: string) => {
  const file = reviewOut(inline);
  expect(file).not.toMatch(/<!--(?:add|del|note)/);
  expect(reviewIn(file)).toBe(inline);
  return file;
};

describe("suggestions in the file", () => {
  it("a replacement is a quote after its paragraph, in words", () => {
    const file = roundTrip(suggestEdit(P, "fast and cheap", "fast, but costs more at scale"));
    expect(file).toBe("# Cache\n\nRedis is fast and cheap. It handles 40k req/s.\n\n> **Suggested edit:** “fast and cheap” → “fast, but costs more at scale”\n\nNext paragraph.\n");
  });

  it("a deletion and an insertion", () => {
    expect(roundTrip(suggestEdit(P, " It handles 40k req/s.", ""))).toContain("> **Suggested edit:** delete “ It handles 40k req/s.”");
    expect(roundTrip(suggestInsert(P, "Redis is fast", " in memory"))).toContain("> **Suggested edit:** after “Redis is fast” add “ in memory”");
  });

  it("an insertion at the start of a paragraph", () => {
    const inline = P.replace("Next paragraph.", "​<!--add: Also: -->Next paragraph.");
    expect(roundTrip(inline)).toContain("Next paragraph.\n\n> **Suggested edit:** before “Next” add “Also: ”");
  });

  it("a note names the words it is on", () => {
    const file = roundTrip(addNote(P, "40k req/s", "Source? The test only measured reads."));
    expect(file).toContain("It handles 40k req/s.\n\n> **Note on “40k req/s”:** Source? The test only measured reads.");
  });

  it("words that occur twice are quoted with enough around them to be found once", () => {
    const md = "# T\n\nThe cache is fast. The disk is fast.\n";
    const inline = md.replace("disk is fast", "disk is <!--del-->fast<!--/del--><!--add: slow-->");
    const file = reviewOut(inline);
    expect(file).toContain("> **Suggested edit:** “disk is fast.” → “disk is slow.”");
    expect(reviewIn(file)).toBe(inline);
  });

  it("several in one paragraph, and in a list (after the whole list, so it isn't split)", () => {
    let md = "# T\n\n- Redis is fast.\n- Valkey is a fork.\n\nAfter.\n";
    md = addNote(suggestEdit(md, "a fork", "a fork of Redis"), "Redis is fast", "How fast?");
    const file = reviewOut(md);
    expect(file).toBe("# T\n\n- Redis is fast.\n- Valkey is a fork.\n\n> **Note on “Redis is fast”:** How fast?\n\n> **Suggested edit:** after “is a fork” add “ of Redis”\n\nAfter.\n");
    expect(reviewIn(file)).toBe(md);
  });

  it("a quote whose words aren't there any more stays as it is", () => {
    const file = "# T\n\nChanged since.\n\n> **Suggested edit:** “fast” → “slow”\n";
    expect(reviewIn(file)).toBe(file);
  });

  it("a quote whose words are now there twice is never put on a guess", () => {
    const file = "# T\n\nIt is fast. It is fast again.\n\n> **Suggested edit:** “is fast” → “is slow”\n";
    expect(reviewIn(file)).toBe(file);
    expect(staleReviews(file)).toEqual(["**Suggested edit:** “is fast” → “is slow”"]);
    expect(staleReviews(reviewOut(suggestEdit(P, "fast and cheap", "fast")))).toEqual([]);
  });

  it("an edit holding curly quotes stays in the comment form", () => {
    const inline = suggestEdit(P, "fast and cheap", "“fast”");
    expect(reviewOut(inline)).toBe(inline);
  });

  it("other viewers' text, and exports, are the paragraph as it was", () => {
    const file = reviewOut(addNote(suggestEdit(P, "fast and cheap", "fast"), "40k", "Source?"));
    expect(stripReviewQuotes(file)).toBe(P);
    expect(stripReview(file)).toBe(P);
  });

  it("leaves a file without any alone, and ordinary quotes too", () => {
    const md = "# T\n\n> A quote of my own.\n\nText.\n";
    expect(reviewOut(md)).toBe(md);
    expect(reviewIn(md)).toBe(md);
    expect(stripReviewQuotes(md)).toBe(md);
  });
});

describe("a suggestion that can't be placed", () => {
  it("is listed by check", async () => {
    const { checkDocument } = await import("../cli/core");
    const md = "# T\n\nIt is fast. It is fast again.\n\n> **Suggested edit:** “is fast” → “is slow”\n";
    expect(checkDocument(md).filter((p) => p.kind === "stale suggestion").map((p) => p.detail)).toEqual([
      "“Suggested edit: “is fast” → “is slow””: its words aren't in the paragraph above it, or are there more than once. Quote enough words to be found once, or remove it if it's done.",
    ]);
  });
});

describe("replacements reduced to the part that differs", () => {
  it("leave a deletion on its own, and the replacement after it, as they are", async () => {
    const { smallestChanges } = await import("../src/review/file-form");
    const text = "a <!--del-->the old<!--/del--> b <!--del-->this<!--/del--><!--add: that--> c";
    expect(smallestChanges(text)).toBe("a <!--del-->the old<!--/del--> b <!--del-->this<!--/del--><!--add: that--> c".replace("<!--del-->this<!--/del--><!--add: that-->", "th<!--del-->is<!--/del--><!--add: at-->"));
    expect(smallestChanges("x <!--del-->gone<!--/del--> y")).toBe("x <!--del-->gone<!--/del--> y");
  });
});

describe("a quote beside a marker that stayed inline", () => {
  // (Found by the laws in review.law.test.ts, once in some 200,000 documents.)
  it("is found when the marker is in the middle of its words", () => {
    // The note on "c" can't be a quote (where it is can't be said in words
    // without a bracket), so it stays inline, inside the "cache " the
    // suggestion's quote names.
    const inline = "1. <!--note: Source?-->c<!--/note-->ache<!--del--> <!--/del--><!--add: ZX-->[cache](https://example.com/a) cache\n\nNext.\n";
    const file = reviewOut(inline);
    expect(file).toBe("1. <!--note: Source?-->c<!--/note-->ache [cache](https://example.com/a) cache\n\n> **Suggested edit:** “cache ” → “cacheZX”\n\nNext.\n");
    expect(reviewIn(file)).toBe(inline);
    expect(staleReviews(file)).toEqual([]);
  });
});
