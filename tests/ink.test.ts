// Drawings made by hand: their source, their preview in characters, and
// what an export makes of them (src/diagrams/ink.ts, ink-png.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import zlib from "node:zlib";
import { INK_COLOURS, INK_EXAMPLE, inkArt, inkCurves, inkSvg, inkWarnings, readInk, simplify, touches, writeInk, type Ink, type InkPoint } from "../src/diagrams/ink";
import { inkPng } from "../src/diagrams/ink-png";
import { chartsIn, diagramFence, drawingsOnly, redrawCharts } from "../src/diagrams/chart-file";
import { cleanMarkdown } from "../src/format/meta";
import { imageInfo } from "../src/word";
import { RUNS } from "./gen/runs";

const point = fc.record({ x: fc.nat({ max: 1600 }), y: fc.nat({ max: 600 }) }).chain((p) => fc.option(fc.nat({ max: 100 }), { nil: undefined }).map((n): InkPoint => (n === undefined ? p : { ...p, p: n })));
const stroke = fc.record({ tool: fc.constantFrom("pen" as const, "highlighter" as const), colour: fc.constantFrom(...Object.keys(INK_COLOURS)), width: fc.integer({ min: 1, max: 200 }), points: fc.array(point, { minLength: 1, maxLength: 20 }) });
const drawing: fc.Arbitrary<Ink> = fc.record({ name: fc.constantFrom("", "Pump circuit", "size: 3 x 4", "Müller's rig, 50%"), width: fc.constant(1600), height: fc.constantFrom(600, 900), strokes: fc.array(stroke, { maxLength: 6 }), unread: fc.constant([]) });

describe("a drawing's source", () => {
  it("reads back as what was written, whatever was drawn", () => {
    fc.assert(fc.property(drawing, (ink) => void expect(readInk(writeInk(ink))).toEqual(ink)), { numRuns: RUNS });
  });

  it("keeps a line it can't read, says so, and draws the rest", () => {
    const source = "size: 1600 x 600\npen blue 4: 10,10 90,90\npen blue 4: 10,10 9O,90\npen mauve 4: 1,1\nhello";
    const ink = readInk(source);
    expect(ink.strokes).toHaveLength(1);
    expect(writeInk(ink).split("\n").slice(2)).toEqual(["pen blue 4: 10,10 9O,90", "pen mauve 4: 1,1", "hello"]);
    expect(inkWarnings(source)).toHaveLength(3);
    expect(inkWarnings(INK_EXAMPLE)).toEqual([]);
  });

  it("keeps points on the paper", () => {
    expect(readInk("pen red 4: 99999,-5\nsize: 200 x 100").strokes[0]?.points).toEqual([{ x: 200, y: 0 }]);
  });
});

describe("simplifying a stroke", () => {
  it("takes out the points a straight line has anyway, and keeps its corners, ends and changes of pressure", () => {
    const line = Array.from({ length: 50 }, (_, i) => ({ x: i * 10, y: 5 }));
    expect(simplify(line)).toEqual([line[0], line[49]]);
    const corner = [...line, ...Array.from({ length: 50 }, (_, i) => ({ x: 490, y: 5 + i * 10 }))];
    expect(simplify(corner)).toContainEqual({ x: 490, y: 5 });
    const pressed = line.map((p, i) => ({ ...p, p: i < 25 ? 20 : 90 }));
    expect(simplify(pressed).length).toBeGreaterThan(2);
  });

  it("never moves the line further than its tolerance", () => {
    fc.assert(
      fc.property(fc.array(point, { minLength: 1, maxLength: 60 }), (points) => {
        const bare = points.map(({ x, y }) => ({ x, y }));
        const kept = simplify(bare, 5);
        expect([kept[0], kept.at(-1)]).toEqual([bare[0], bare.at(-1)]);
        for (const p of bare) expect(touches({ tool: "pen", colour: "black", width: 1, points: kept }, p, 4.6)).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the preview in characters", () => {
  it("is braille only, at most 72 wide, with no empty line and none at its ends", () => {
    fc.assert(
      fc.property(drawing, (ink) => {
        const art = inkArt(writeInk(ink));
        if (!ink.strokes.length) return void expect(art).toBe("");
        const rows = art.split("\n");
        for (const r of rows) expect(r).toMatch(/^[\u2800-\u28ff]{1,72}$/);
        expect([rows[0], rows.at(-1)].some((r) => /^\u2800*$/.test(r ?? ""))).toBe(false);
      }),
      { numRuns: RUNS },
    );
  });

  it("puts a line where it was drawn", () => {
    expect(inkArt("size: 1600 x 600\npen black 4: 0,0 1599,0")).toBe("⠉".repeat(72));
    expect(inkArt("size: 1600 x 600\nhighlighter yellow 30: 0,300 1599,300\npen black 4: 0,0 1599,0")).toBe("⠉".repeat(72));
  });
});

describe("a drawing in a file", () => {
  const block = diagramFence("drawing", INK_EXAMPLE);
  const md = `# Rig\n\nText.\n\n${block}\n\nMore.\n`;

  it("is found with its source, is left alone when it is right, and drawn again when its source changes", () => {
    expect(chartsIn(md)).toMatchObject([{ kind: "drawing", source: INK_EXAMPLE, sourced: true }]);
    expect(redrawCharts(md)).toBe(md);
    const changed = md.replace("pen black 4: 860,380 1400,380\n", "");
    expect(redrawCharts(changed)).not.toBe(changed);
  });

  it("goes to other tools as its preview, and to a page or Word with its strokes", () => {
    expect(drawingsOnly(md)).toContain(`\`\`\`text\n${inkArt(INK_EXAMPLE)}\n\`\`\``);
    expect(cleanMarkdown(md)).not.toContain("pen black");
    expect(cleanMarkdown(md, true)).toContain(block);
  });
});

describe("the smooth drawing", () => {
  it("starts and ends where the pen did", () => {
    fc.assert(
      fc.property(stroke, (s) => {
        const curves = inkCurves(s);
        expect([curves[0]?.from, curves.at(-1)?.to]).toEqual([s.points[0], s.points.at(-1)]);
      }),
      { numRuns: RUNS },
    );
  });

  it("keeps a box's corners and rounds a gentle curve", () => {
    const near = (points: InkPoint[], to: InkPoint) =>
      Math.min(...inkCurves({ tool: "pen", colour: "black", width: 4, points }).flatMap(({ from, by, to: end }) => [0, 0.25, 0.5, 0.75, 1].map((t) => Math.hypot((1 - t) ** 2 * from.x + 2 * t * (1 - t) * by.x + t * t * end.x - to.x, (1 - t) ** 2 * from.y + 2 * t * (1 - t) * by.y + t * t * end.y - to.y))));
    expect(near([{ x: 0, y: 0 }, { x: 0, y: 300 }, { x: 300, y: 300 }], { x: 0, y: 300 })).toBeLessThan(5);
    expect(near([{ x: 0, y: 0 }, { x: 100, y: 40 }, { x: 200, y: 0 }], { x: 100, y: 40 })).toBeGreaterThan(8);
  });

  it("is an SVG with nothing of the name's own in its markup, wider where the pen pressed", () => {
    const svg = inkSvg('name: <script>"x"&\nsize: 1600 x 600\npen blue 10: 0,0,10 50,0,10 100,0,90 150,0,90', () => "red");
    expect(svg).not.toContain("<script");
    const widths = [...svg.matchAll(/stroke-width="([\d.]+)"/g)].map((m) => Number(m[1]));
    expect(widths[0]).toBeLessThan(widths.at(-1)!);
  });

  it("is a PNG whose pixels are where the strokes are", () => {
    const png = inkPng("size: 200 x 100\npen red 10: 20,50 180,50");
    expect(imageInfo(png)).toMatchObject({ type: "png", width: 200, height: 100 });
    // Its one block of data, after the signature and the header (8 + 25 bytes).
    const size = new DataView(png.buffer, png.byteOffset).getUint32(33);
    const rows = zlib.inflateSync(png.subarray(41, 41 + size));
    const pixel = (x: number, y: number) => [...rows.subarray(y * 601 + 1 + x * 3, y * 601 + 4 + x * 3)];
    expect([pixel(100, 50), pixel(100, 5)]).toEqual([[197, 34, 31], [255, 255, 255]]);
  });
});
