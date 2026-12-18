import { describe, expect, it } from "vitest";
import { EXPORT_FAMILIES, EXPORT_MONO, faceParts, familiesIn, partNeeded, type FacePart } from "../src/export-fonts";
import { PRESETS, fontsWanted, presetText } from "../src/print";
import { TEXT_FONTS } from "../src/text-settings";
import { exportStyleBlock, metaBlocks, parseExportStyle, parseMeta } from "../src/format/meta";

const css = `/* inter-latin-ext-400-normal */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-display: swap;
  font-weight: 400;
  src: url(./files/inter-latin-ext-400-normal.woff2) format('woff2'), url(./files/inter-latin-ext-400-normal.woff) format('woff');
  unicode-range: U+0100-02BA,U+2020,U+20A0-20AB;
}
/* inter-latin-400-normal */
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 400;
  src: url(./files/inter-latin-400-normal.woff2) format('woff2');
  unicode-range: U+0000-00FF,U+0131,U+2000-206F;
}`;
const chars = (s: string) => new Set([...s].map((c) => c.codePointAt(0)!));

describe("the fonts an exported page carries", () => {
  it("reads a font package's parts: family, face, file and characters", () => {
    const parts = faceParts(css);
    expect(parts.map((p) => p.file)).toEqual(["inter-latin-ext-400-normal.woff2", "inter-latin-400-normal.woff2"]);
    expect(parts[0]).toMatchObject({ family: "Inter", style: "normal", weight: "400" });
    expect(parts[0]!.ranges).toEqual([[0x100, 0x2ba], [0x2020, 0x2020], [0x20a0, 0x20ab]]);
  });
  it("carries only the parts the text has characters in", () => {
    const [ext, latin] = faceParts(css) as [FacePart, FacePart];
    expect(partNeeded(latin, chars("Plain English text."))).toBe(true);
    expect(partNeeded(ext, chars("Plain English text."))).toBe(false);
    expect(partNeeded(ext, chars("Dvořák"))).toBe(true);
    // A space alone asks for nothing.
    expect(partNeeded(latin, chars(" \n"))).toBe(false);
  });
  it("finds the carried families a font list names", () => {
    expect(familiesIn(`Arial, "Liberation Sans", Arimo, sans-serif`)).toEqual(["Arimo"]);
    expect(familiesIn(`Georgia, Gelasio, serif`)).toEqual([]);
  });
  it("every style's own font list names a font the page carries", () => {
    for (const p of PRESETS) expect(familiesIn(presetText(p.id).stack), p.name).not.toEqual([]);
  });
  it("a page with code carries the code font, and one without doesn't", () => {
    expect(fontsWanted("# T\n\nWords.\n", "simplesaurus")).toEqual(["Inter"]);
    expect(fontsWanted("# T\n\n```\ncode\n```\n", "simplesaurus")).toEqual(["Inter", EXPORT_MONO]);
    expect(fontsWanted("# T\n\nWords.\n", "simplesaurus", { font: "times" })).toEqual(["Tinos"]);
  });
  it("names only families it has", () => {
    for (const f of TEXT_FONTS) for (const name of familiesIn(f.stack)) expect(name in EXPORT_FAMILIES).toBe(true);
  });
});

describe("a document's own export style", () => {
  it("is one hidden line, read back as the style's name", () => {
    const line = exportStyleBlock("report");
    expect(line).toBe("<!-- simplesaurus:export report -->");
    const found = metaBlocks(`# T\n\nText.\n\n${line}\n`).map((b) => parseMeta(b)).find((m) => m?.kind === "export");
    expect(parseExportStyle(found ?? undefined)).toBe("report");
  });
  it("is none for a document that stores none, or something that isn't a name", () => {
    expect(parseExportStyle(undefined)).toBeNull();
    expect(parseExportStyle({ kind: "export", head: "two words", body: "" })).toBeNull();
  });
});
