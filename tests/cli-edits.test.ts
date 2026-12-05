// Edits an agent makes through the command instead of on the file
// (cli/core.ts): renaming everywhere, many edits at once, and diagrams
// whose source was changed outside Simplesaurus.
import { describe, expect, it } from "vitest";
import { diagramBlock, findHeading, normalise, redrawDiagrams, replaceAll, replaceMany } from "../cli/core";
import { chartsIn } from "../src/diagrams/chart-file";
import { render } from "../src/diagrams/render";

const flow = diagramBlock("flow", "Offload CLI -> Offload daemon\nOffload daemon -> EC2");
const DOC = normalise(`# Offload\n\nOffload runs builds on EC2. Offload is configured per repository.\n\n${flow.markdown}\n\nThe \`offload\` command stays the same.\n`);

describe("replace --all", () => {
  it("renames in the prose and in diagrams, which stay tied to their sources", () => {
    const { md, count } = replaceAll(DOC, "Offload", "Broncio");
    expect(md).toContain("# Broncio\n\nBroncio runs builds on EC2. Broncio is configured per repository.");
    expect(md).not.toMatch(/Offload/);
    // The diagram was drawn again from its renamed source, under its drawing.
    const [d] = chartsIn(md);
    expect(d).toMatchObject({ kind: "flow", sourced: true, source: "Broncio CLI -> Broncio daemon\nBroncio daemon -> EC2" });
    expect(d!.art).toContain("Broncio daemon");
    expect(d!.art).toBe(render("flow", d!.source));
    expect(count).toBe(4);
    // Inline code is part of the prose too, but only whole matches change.
    expect(md).toContain("The `offload` command");
  });

  it("says so when the text isn't there", () => {
    expect(() => replaceAll(DOC, "Nowhere", "x")).toThrow(/Couldn't find/);
  });
});

describe("replace --from-file", () => {
  it("makes every edit, in order", () => {
    const { md, count } = replaceMany(DOC, [
      { old: "runs builds on EC2", new: "runs builds and tests on EC2" },
      { old: "Offload", new: "Broncio", all: true },
    ]);
    expect(md).toContain("Broncio runs builds and tests on EC2.");
    expect(count).toBe(5);
  });

  it("changes nothing if any edit's text is missing, and says which", () => {
    expect(() => replaceMany(DOC, [{ old: "runs builds", new: "runs" }, { old: "not in it", new: "x" }])).toThrow(/edit 2 of 2: Couldn't find “not in it”[\s\S]*Nothing was changed\./);
    expect(() => replaceMany(DOC, [{ old: "x" } as { old: string; new: string }])).toThrow(/needs "old" and "new"/);
  });
});

describe("diagram --redraw after an edit outside Simplesaurus", () => {
  it("a source changed in another editor shows as differing from its drawing, and --force draws it again", async () => {
    const { checkDocument } = await import("../cli/core");
    const edited = DOC.replace("Offload daemon -> EC2\n```", "Offload daemon -> EC2 instances\n```");
    expect(checkDocument(edited).filter((p) => p.kind === "diagram").map((p) => p.detail)).toEqual([expect.stringContaining("drawing differs from its source")]);
    expect(redrawDiagrams(edited)).toMatchObject({ redrawn: 0, skipped: 1 });
    const { md, redrawn } = redrawDiagrams(edited, true);
    expect(redrawn).toBe(1);
    expect(chartsIn(md)[0]!.art).toContain("EC2 instances");
    expect(checkDocument(md).filter((p) => p.kind === "diagram")).toEqual([]);
  });
});

describe("a diagram replaced by rewriting its section", () => {
  it("takes its source with it: nothing is left behind", async () => {
    const { checkDocument, writeSection } = await import("../cli/core");
    const doc = normalise(`# T\n\n## Parts\n\n${diagramBlock("flow", "A -> B").markdown}\n`);
    const rewritten = writeSection(doc, "Parts", diagramBlock("flow", "X -> Y -> Z").markdown, "replace");
    expect(chartsIn(rewritten).map((c) => c.source)).toEqual(["X -> Y -> Z"]);
    expect(checkDocument(rewritten).filter((p) => p.kind === "diagram")).toEqual([]);
    expect(rewritten).not.toContain("<!--");
  });
});

describe("a heading named by the heading above it", () => {
  const md = "# Guide\n\n## Editor\n\n### Its job\n\nDraws.\n\n## Native app\n\n### Its job\n\nSaves.\n\n### A > B\n\nBoth.\n";
  const body = (name: string) => {
    const h = findHeading(md, name);
    return md.slice(h.bodyStart, h.end).trim();
  };

  it("picks out one of several headings with the same words", () => {
    expect(body("Editor > Its job")).toBe("Draws.");
    expect(body("native > its")).toBe("Saves.");
    expect(body("Guide > Native app > Its job")).toBe("Saves.");
  });

  it("says how to name each one when the words alone match several", () => {
    expect(() => findHeading(md, "Its job")).toThrow('"Guide > Editor > Its job"\n  "Guide > Native app > Its job"');
  });

  it("still finds a heading with > in its own words, and refuses a path that leads nowhere", () => {
    expect(body("A > B")).toBe("Both.");
    expect(() => findHeading(md, "Editor > Missing")).toThrow("no heading");
  });
});
