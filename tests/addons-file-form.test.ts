// An add-on's block in the file (src/addons/file-form.ts): one code block,
// its drawing, the source line, its source.
import { describe, expect, it } from "vitest";
import { SOURCE_LINE, addonBlocksIn, artOf, blockText, drawBlocks, fenced, splitBlock } from "../src/addons/file-form";
// @ts-expect-error: plain JavaScript, as add-ons are written
import { blocksIn } from "../addons/sdk.mjs";

describe("an add-on's block in the file", () => {
  it("is its drawing, the source line, and its source; or all source, not drawn yet", () => {
    expect(blockText("A ██", "A: 1\n")).toBe(`A ██\n${SOURCE_LINE}\nA: 1`);
    expect(splitBlock(blockText("A ██\nB  ██", "A: 1\nB: 2"))).toEqual({ art: "A ██\nB  ██", source: "A: 1\nB: 2" });
    expect(splitBlock("A: 1\n")).toEqual({ art: null, source: "A: 1" });
  });

  it("draws blocks not drawn yet, and ones whose drawing no longer matches", async () => {
    const md = "# Plan\n\n```gantt\nA: 1\n```\n\nText.\n\n" + fenced("gantt", "[B: 2]", "B: 2") + "\n\n" + fenced("gantt", "[old]", "C: 3") + "\n\n```gantt\nbad\n```\n\n```kanban\nK\n```\n";
    expect(addonBlocksIn(md, ["gantt"]).map((b) => [b.art, b.source])).toEqual([[null, "A: 1"], ["[B: 2]", "B: 2"], ["[old]", "C: 3"], [null, "bad"]]);
    const { md: out, drawn } = await drawBlocks(md, ["gantt"], async (_l, s) => (s === "bad" ? null : `[${s}]`));
    expect(drawn).toBe(2);
    expect(out).toBe("# Plan\n\n" + fenced("gantt", "[A: 1]", "A: 1") + "\n\nText.\n\n" + fenced("gantt", "[B: 2]", "B: 2") + "\n\n" + fenced("gantt", "[C: 3]", "C: 3") + "\n\n```gantt\nbad\n```\n\n```kanban\nK\n```\n");
    // The add-on library reads it the same.
    expect(blocksIn(out, "gantt").map((b: { art: string | null; source: string }) => [b.art, b.source])).toEqual(addonBlocksIn(out, ["gantt"]).map((b) => [b.art, b.source]));
  });

  it("is drawn as the add-on's text form, never ending the block or splitting it", () => {
    expect(artOf({ text: "bars  \n" })).toBe("bars");
    expect(artOf({})).toBe("");
    expect(artOf({ text: "```\nx" })).not.toMatch(/^```/m);
    expect(splitBlock(blockText(artOf({ text: `a\n${SOURCE_LINE}\nb` }), "S")).source).toBe("S");
  });
});
