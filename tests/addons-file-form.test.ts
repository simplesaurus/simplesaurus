// An add-on's block in the file (src/addons/file-form.ts): the drawing as
// text where it was, the source hidden at the end, linked by a hash.
import { describe, expect, it } from "vitest";
import { artOf, drawSourceBlocks, drawnIn, makeAddonComment, parseAddonComment, redrawn, sourceBlocksIn } from "../src/addons/file-form";
import { metaToEnd } from "../src/format/meta";

describe("an add-on's block in the file", () => {
  it("keeps its source in a hidden block, whatever the source holds", () => {
    const source = "A: x --> y\n<!-- nested -->\n-&#45;>";
    const c = makeAddonComment("gantt", "art", source);
    expect(c.startsWith("<!-- simplesaurus:addon gantt ")).toBe(true);
    expect(c.slice(4, -3)).not.toContain("-->");
    expect(parseAddonComment(c)).toMatchObject({ language: "gantt", source });
    expect(parseAddonComment("<!-- simplesaurus:addon ../x 12345678\nx\n-->")).toBeNull();
  });

  it("draws blocks written as source into the file's form, and draws one again", async () => {
    const md = "# Plan\n\n```gantt\nA: 1\n```\n\nText.\n\n```gantt\nbad\n```\n\n```kanban\nB\n```\n";
    expect(sourceBlocksIn(md, ["gantt"]).map((b) => b.source)).toEqual(["A: 1", "bad"]);
    const { md: out, drawn } = await drawSourceBlocks(md, ["gantt"], async (_l, s) => (s === "bad" ? null : `[${s}]`));
    expect(drawn).toBe(1);
    expect(out).toBe(`# Plan\n\n\`\`\`text\n[A: 1]\n\`\`\`\n\nText.\n\n\`\`\`gantt\nbad\n\`\`\`\n\n\`\`\`kanban\nB\n\`\`\`\n\n${makeAddonComment("gantt", "[A: 1]", "A: 1")}\n`);
    const [d] = drawnIn(out);
    expect(d).toMatchObject({ language: "gantt", source: "A: 1", art: "[A: 1]" });
    const again = redrawn(out, d!, "[A: 2]", "A: 2");
    expect(drawnIn(again)).toMatchObject([{ source: "A: 2", art: "[A: 2]" }]);
    // Its hidden block stays at the end when the file is saved.
    expect(metaToEnd(again).trimEnd().endsWith("A: 2\n-->")).toBe(true);
  });

  it("is drawn as its text form, or its source, never closing the code block", () => {
    expect(artOf({ text: "bars  \n" }, "src")).toBe("bars");
    expect(artOf({}, "src\n")).toBe("src");
    expect(artOf({ text: "```\nx" }, "")).not.toMatch(/^```/m);
  });
});
