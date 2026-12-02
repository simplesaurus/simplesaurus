import { describe, expect, it } from "vitest";
import { codeSpans, mapProse, matchProse } from "../src/format/prose";
import { figureProblems, renumberFigures } from "../src/figures";

const up = (s: string) => s.toUpperCase();

describe("the prose of a Markdown file", () => {
  it("leaves inline code and code blocks as they are", () => {
    expect(mapProse("a `b` c", up)).toBe("A `b` C");
    expect(mapProse("a ``b ` c`` d", up)).toBe("A ``b ` c`` D");
    expect(mapProse("a\n\n```ts\nb\n```\n\nc", up)).toBe("A\n\n```ts\nb\n```\n\nC");
    expect(mapProse("a\n\n~~~\nb\n```\nc\n~~~\n\nd", up)).toBe("A\n\n~~~\nb\n```\nc\n~~~\n\nD");
    expect(mapProse("no code here", up)).toBe("NO CODE HERE");
  });
  it("takes a lone backtick, or one across a blank line, for text", () => {
    expect(mapProse("it's a ` mark", up)).toBe("IT'S A ` MARK");
    expect(mapProse("a ` b\n\nc ` d", up)).toBe("A ` B\n\nC ` D");
  });
  it("takes a code block left open as code to the end", () => {
    expect(mapProse("a\n\n```\nb\nc", up)).toBe("A\n\n```\nb\nc");
  });
  it("gives code's places in order", () => {
    expect(codeSpans("a `b` c\n\n```\nd\n```")).toEqual([[2, 5], [9, 18]]);
  });
  it("finds a pattern in prose only, with its place in the file", () => {
    const found = matchProse("x1 `x2` x3\n\n```\nx4\n```\n", /x\d/g);
    expect(found.map((m) => [m[0], m.index])).toEqual([["x1", 0], ["x3", 8]]);
  });
});

describe("a reference to a figure written as an example, in code", () => {
  const doc = "See [Figure 9](#fig-a), written `[Figure 2](#fig-latency)` or `[[fig:fig-latency]]`.\n\n```md\n[Figure 3](#fig-b) and [[fig:fig-b]]\n```\n\n```text\ndrawing\n```\n\n*Figure 9.* A drawing.\n\n<!-- simplesaurus:figure fig-a 00000000 diagram -->\n";
  it("is not renumbered", () => {
    const out = renumberFigures(doc);
    expect(out).toContain("`[Figure 2](#fig-latency)` or `[[fig:fig-latency]]`");
    expect(out).toContain("```md\n[Figure 3](#fig-b) and [[fig:fig-b]]\n```");
  });
  it("is not reported as pointing at no figure", () => {
    expect(figureProblems(doc).filter((p) => p.includes("fig-latency") || p.includes("fig-b"))).toEqual([]);
  });
});
