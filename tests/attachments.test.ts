import { describe, expect, it } from "vitest";
import { attachmentsBlock, BLOCK, parseAttachments } from "../src/attachments";
import { exportMarkdown, normalise } from "../cli/core";

describe("attachments", () => {
  it("reads back the list it writes, with labels made safe", () => {
    const list = [
      { path: ".attachments/brief-1.pdf", label: "Essay brief", brief: true },
      { path: ".attachments/rubric-2.docx", label: "Rubric | v2 -->", brief: false },
    ];
    const block = attachmentsBlock(list);
    const back = parseAttachments(BLOCK.exec(block)![1]);
    expect(back).toEqual([list[0], { ...list[1], label: "Rubric / v2 →" }]);
    expect(block).not.toMatch(/-->[\s\S]*-->/);
  });

  it("ignores lines that aren't attachments", () => {
    expect(parseAttachments("../secret.md | x\n.attachments/a.pdf\n")).toEqual([{ path: ".attachments/a.pdf", label: "a.pdf", brief: false }]);
  });

  it("stays at the end of the file and out of exports", () => {
    const md = `# Essay\n\n${attachmentsBlock([{ path: ".attachments/a.pdf", label: "Brief", brief: true }])}\n\nText added later.\n`;
    const n = normalise(md);
    expect(n.trimEnd().endsWith("-->")).toBe(true);
    expect(exportMarkdown(n)).not.toContain("attachments");
  });
});
