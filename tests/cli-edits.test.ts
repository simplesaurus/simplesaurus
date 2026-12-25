// Edits an agent makes through the command instead of on the file
// (cli/core.ts): renaming everywhere, many edits at once, and diagrams
// whose source was changed outside Simplesaurus.
import { describe, expect, it } from "vitest";
import { diagramBlock, findHeading, normalise, redrawDiagrams, replaceAll, replaceMany } from "../cli/core";
import { diagramFence } from "../src/diagrams/chart-file";
import { INK_EXAMPLE } from "../src/diagrams/ink";
import { chartsIn } from "../src/diagrams/chart-file";
import { render } from "../src/diagrams/render";

const flow = diagramBlock("flow", "Offload CLI -> Offload daemon\nOffload daemon -> EC2");
const DOC = normalise(`# Offload\n\nOffload runs builds on EC2. Offload is configured per repository.\n\n${flow.markdown}\n\nThe \`offload\` command stays the same.\n`);

it("replacing everywhere changes a hand-made drawing's name, and never its strokes", () => {
  const block = diagramFence("drawing", INK_EXAMPLE);
  const doc = `# T\n\nA black tank, 380 litres.\n\n${block}\n`;
  const ink = (md: string) => md.slice(md.indexOf("```"));
  expect(replaceAll(doc, "black", "dark")).toEqual({ md: doc.replace("A black", "A dark"), count: 1 });
  expect(ink(replaceAll(doc, "380", "400").md)).toBe(ink(doc));
  expect(ink(replaceAll(doc, "pump", "valve").md)).toBe(ink(doc).replace("Tank and pump", "Tank and valve"));
  expect(() => replaceAll(doc, "pen", "ink")).toThrow(/Couldn't find/);
});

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
  it("a source changed in another editor shows as differing from its drawing, and is drawn again without being forced", async () => {
    const { checkDocument } = await import("../cli/core");
    const edited = DOC.replace("Offload daemon -> EC2\n```", "Offload daemon -> EC2 instances\n```");
    expect(checkDocument(edited).filter((p) => p.kind === "diagram").map((p) => p.detail)).toEqual([expect.stringContaining("drawing differs from its source")]);
    const { md, redrawn } = redrawDiagrams(edited);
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

describe("sections with the same heading", () => {
  const DOC = normalise("# Binder\n\n## Sequence liabilities\n\nFirst run.\n\n### Detail\n\nA.\n\n## Sequence liabilities\n\nSecond run.\n\n## End\n\nDone.\n");
  it("are named with their line numbers when one is asked for, and chosen with nth", async () => {
    const { findHeading, readSection, writeSection } = await import("../cli/core");
    expect(() => findHeading(DOC, "Sequence liabilities")).toThrow(/matches 2 headings, some the same all the way up:\n {2}1\. line 3: "Binder > Sequence liabilities"\n {2}2\. line 11: "Binder > Sequence liabilities"\nChoose one with --nth N\./);
    expect(readSection(DOC, "Sequence liabilities", 2)).toBe("## Sequence liabilities\n\nSecond run.\n");
    expect(writeSection(DOC, "Sequence liabilities", "Redone.", "replace", 2)).toContain("## Sequence liabilities\n\nRedone.\n\n## End");
    expect(() => findHeading(DOC, "Sequence liabilities", 3)).toThrow(/matches 2 headings, so there is no 3/);
  });

  it("can be taken out, one at a time, with their subsections", async () => {
    const { deleteSection } = await import("../cli/core");
    expect(deleteSection(DOC, "Sequence liabilities", 1).md).toBe("# Binder\n\n## Sequence liabilities\n\nSecond run.\n\n## End\n\nDone.\n");
    expect(deleteSection(DOC, "End").md).toBe("# Binder\n\n## Sequence liabilities\n\nFirst run.\n\n### Detail\n\nA.\n\n## Sequence liabilities\n\nSecond run.\n");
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

  it("finds a heading by its words as they are read, and lists only the first ten in an error", () => {
    const md = `# Changes\n\n## [v0.8.40](https://a.example/40)\n\nx\n\n## [0.8.4](https://a.example/4) - 2026-01-02\n\ny\n\n## **Bold** \`code\`\n\nz\n${Array.from({ length: 12 }, (_, i) => `\n### Part ${i}\n\nw\n`).join("")}`;
    expect(findHeading(md, "0.8.4").text).toBe("[0.8.4](https://a.example/4) - 2026-01-02");
    expect(findHeading(md, "0.8.40").text).toBe("[v0.8.40](https://a.example/40)");
    expect(findHeading(md, "Bold code").text).toBe("**Bold** `code`");
    expect(() => findHeading(md, "0.8")).toThrow("no heading");
    expect(() => findHeading(md, "Missing")).toThrow("… and 6 more: simplesaurus outline lists them all");
    expect(() => findHeading(md, "Part")).toThrow(/matches 12 headings[^]*… and 2 more\n/);
  });
});
