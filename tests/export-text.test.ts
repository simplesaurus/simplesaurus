// @vitest-environment jsdom
// Styles decide the look at export time; Text sets an assignment's font,
// size, line spacing and margins over any style, for PDF, HTML and Word,
// and says in words what the export will have.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onDocument } from "./on-screen";
import { unzipSync, strFromU8 } from "fflate";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { openExportDialog } from "../src/export";
import { PRESETS, buildDocument, presetText } from "../src/print";
import { markdownToWord } from "../src/word";
import { MARGINS, TEXT_SIZES, cssLeading, marginsText } from "../src/text-settings";

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
});

const A4 = { name: "A4", width: 210, height: 297 };
const MD = "# Title\n\n## Part\n\nSome text.\n";

describe("text settings in PDF and HTML", () => {
  it("set the font, size and line spacing over the style's", () => {
    const html = buildDocument(MD, { title: "T", preset: "simplesaurus", paper: null, authorDate: true, text: { font: "times", size: 12, spacing: 2 } });
    expect(html).toContain(`--font: "Times New Roman"`);
    expect(html).toContain("--size: 12pt;");
    expect(html).toContain(`--leading: ${cssLeading(2)};`);
  });

  it("scale the style's headings with the text, so they stay larger", () => {
    const own = presetText("simplesaurus").size;
    const html = buildDocument(MD, { title: "T", preset: "simplesaurus", paper: null, authorDate: true, text: { size: own * 2 } });
    expect(html).toContain("h1 { font-size: 48pt; }");
  });

  it("set every margin of the pages", () => {
    const html = buildDocument(MD, { title: "T", preset: "simplesaurus", paper: A4, authorDate: true, text: { margin: 30 } });
    const cfg = JSON.parse(/<script type="application\/json" id="pl-cfg">([^<]*)<\/script>/.exec(html)![1]);
    expect(cfg.margins).toEqual([30, 30, 30, 30]);
  });

  it("change nothing when none is set", () => {
    const o = { title: "T", preset: "school" as const, paper: null, authorDate: true };
    const strip = (s: string) => s.replace(/nonce-[^']+'|nonce="[^"]+"/g, "");
    expect(strip(buildDocument(MD, { ...o, text: {} }))).toBe(strip(buildDocument(MD, o)));
  });
});

describe("the styles", () => {
  it("include School, a technical report and the look-alikes", () => {
    expect(PRESETS.map((p) => p.id)).toEqual(expect.arrayContaining(["school", "simplesaurus", "report", "word", "docs", "latex"]));
  });
});

describe("text settings in Word", () => {
  const xml = async (text?: Parameters<typeof markdownToWord>[1]["text"], margins?: number[]) => strFromU8(unzipSync(await markdownToWord(MD, { title: "T", paper: { width: 210, height: 297 }, text, margins }))["word/styles.xml"]);
  const doc = async (text?: Parameters<typeof markdownToWord>[1]["text"], margins?: number[]) => strFromU8(unzipSync(await markdownToWord(MD, { title: "T", paper: { width: 210, height: 297 }, text, margins }))["word/document.xml"]);

  it("set the font, size and line spacing", async () => {
    const s = await xml({ font: "times", size: 12, spacing: 2 });
    expect(s).toContain('w:ascii="Times New Roman"');
    expect(s).toContain('<w:sz w:val="24"/>');
    expect(s).toContain('w:line="480"');
  });

  it("hold every size and margin offered exactly: half points and whole twips", async () => {
    for (const size of TEXT_SIZES) {
      expect(Number.isInteger(size * 2), `${size} pt`).toBe(true);
      expect(await xml({ size })).toContain(`<w:sz w:val="${size * 2}"/>`);
    }
    // ½ inch and 2 inches are Word's Narrow and Wide: 720 and 2880 twips.
    expect(await doc({ margin: 12.7 })).toMatch(/w:top="720"[^>]*w:left="720"/);
    expect(await doc({ margin: 50.8 })).toMatch(/w:top="2880"[^>]*w:left="2880"/);
  });

  it("set the margins, or take the style's", async () => {
    expect(await doc({ margin: 25.4 })).toMatch(/w:top="1440"[^>]*w:left="1440"/);
    expect(await doc({}, [20, 20, 30, 30])).toMatch(/w:top="1134"[^>]*w:left="1701"/);
  });

  it("keep Word's defaults when none is set", async () => {
    const s = await xml();
    expect(s).toContain('w:ascii="Calibri"');
    expect(s).toContain('<w:sz w:val="22"/>');
  });
});

describe("the Export window's Text settings", () => {
  const open = (remembered?: object) => {
    if (remembered) localStorage.setItem("simplesaurus:export", JSON.stringify(remembered));
    onDocument();
    openExportDialog({ title: "T", paged: true, layout: "a4", markdown: () => MD, file: () => MD }, { style: "apa", setStyle: () => {} });
    const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
    const choose = (format: string) => {
      const r = q<HTMLInputElement>(`input[name=format][value=${format}]`);
      r.checked = true;
      r.dispatchEvent(new Event("change"));
    };
    const set = (cls: string, value: string) => {
      const sel = q<HTMLSelectElement>(cls);
      sel.value = value;
      sel.dispatchEvent(new Event("change"));
    };
    return { q, choose, set };
  };

  it("are shown for PDF, HTML and Word, not Markdown; margins not for HTML", () => {
    const { q, choose } = open();
    expect(q(".export-text").hidden).toBe(true);
    choose("pdf");
    expect(q(".export-text").hidden).toBe(false);
    expect(q(".export-margin").hidden).toBe(false);
    choose("html");
    expect(q(".export-margin").hidden).toBe(true);
    choose("word");
    expect(q(".export-text").hidden).toBe(false);
    expect(q(".export-presets").hidden).toBe(false);
  });

  it("say what the export will have, in an assignment's words", () => {
    const { q } = open({ format: "pdf", preset: "school" });
    expect(q(".export-text-summary").textContent).toBe("Arial, 12 pt, 1.5 line spacing, 1 inch (2.54 cm) margins.");
  });

  it("follow what is chosen, and the preview with it", () => {
    const { q, set } = open({ format: "pdf", preset: "simplesaurus" });
    set(".export-font-select", "arial");
    set(".export-size-select", "12");
    set(".export-spacing-select", "1.5");
    set(".export-margin-select", "25");
    expect(q(".export-text-summary").textContent).toBe("Arial, 12 pt, 1.5 line spacing, 2.5 cm margins.");
    expect(q<HTMLIFrameElement>(".export-frame").srcdoc).toContain("--size: 12pt;");
  });

  it("give a Word file the style's text", () => {
    const { q } = open({ format: "word", preset: "school" });
    expect(q(".export-text-summary").textContent).toBe("Arial, 12 pt, 1.5 line spacing, 1 inch (2.54 cm) margins.");
  });

  it("are remembered for the next export", () => {
    open({ format: "pdf" }).set(".export-size-select", "12");
    document.body.innerHTML = "";
    const { q } = open();
    expect(q<HTMLSelectElement>(".export-size-select").value).toBe("12");
  });
});

describe("the sizes and margins offered", () => {
  it("run from 8 to 18 pt and 1 cm to 2 inches, in order, each named in the summary as in the list", () => {
    expect(TEXT_SIZES[0]).toBe(8);
    expect(TEXT_SIZES.at(-1)).toBe(18);
    expect([...TEXT_SIZES].sort((a, b) => a - b)).toEqual(TEXT_SIZES);
    expect(MARGINS.map((m) => m.value)).toEqual([...MARGINS.map((m) => m.value)].sort((a, b) => a - b));
    expect(marginsText([12.7])).toBe("½ inch (1.27 cm) margins");
    expect(marginsText([15])).toBe("1.5 cm margins");
    expect(marginsText([20, 30])).toBe("margins of 2 to 3 cm");
  });
});
