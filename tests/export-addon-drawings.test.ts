// @vitest-environment jsdom
// Add-on blocks in HTML, PDF and Word exports: the add-on's drawing, not its source (src/export.ts).
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
import { drawingKey, embedImagesInHtml, withDrawings } from "../src/export";
import { cleanMarkdown } from "../src/format/meta";
import { buildDocument } from "../src/print";

const source = "type: bar\n\nWeek,A\n1,2";
const file = `# R\n\nText.\n\n\`\`\`quickchart\nBar chart (A for 1)\n── source ──\n${source}\n\`\`\`\n\n*Figure 1.* Yield.\n\n\`\`\`gantt\nA: 2027-01-01 -> 2027-01-02\n\`\`\`\n`;

describe("exporting add-on blocks", () => {
  it("puts each drawn block in as a picture of its drawing, kept with its caption", () => {
    const key = drawingKey("quickchart", source);
    const data = new Map([[key, "data:image/svg+xml;base64,PHN2Zy8+"]]);
    const md = withDrawings(cleanMarkdown(file), ["quickchart", "gantt"], data);
    expect(md).toContain(`![Bar chart (A for 1)](${key})`);
    expect(md).not.toContain("── source ──");
    // A block with no drawing stays as it was.
    expect(md).toContain("```gantt");
    const page = embedImagesInHtml(buildDocument(md, { title: "R", preset: "simplesaurus", paper: null, authorDate: false }), data);
    expect(page).toContain('src="data:image/svg+xml;base64,PHN2Zy8+"');
    expect(page).not.toContain("Week,A");
  });

  it("leaves a document without add-ons' blocks as it is", () => {
    const md = cleanMarkdown(file);
    expect(withDrawings(md, ["quickchart"], new Map())).toBe(md);
    expect(withDrawings(md, [], new Map([[drawingKey("quickchart", source), "x"]]))).toBe(md);
  });
});
