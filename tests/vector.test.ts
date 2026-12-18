import { describe, expect, it } from "vitest";
import { CH, CW, drawingSvg, type DiagramTheme } from "../src/diagrams/vector";

const theme: DiagramTheme = { ink: "#111", line: 1, radius: 0, fill: "#eee", boxInk: "#222", frame: "none", text: "#333", bar: "#00f" };
const count = (svg: string, tag: string) => svg.split(`<${tag} `).length - 1;

describe("a drawing in box characters, redrawn as shapes", () => {
  const box = "┌─────┐\n│ API │\n└─────┘\n";

  it("is a picture as wide as its characters, in ems so it scales with the text", () => {
    const svg = drawingSvg(box, theme);
    expect(svg).toContain(`viewBox="0 0 ${7 * CW} ${3 * CH}"`);
    expect(svg).toContain('width="4.2em"');
  });

  it("draws a box as four whole lines and a fill, its word centred in the box's colour", () => {
    const svg = drawingSvg(box, theme);
    expect(count(svg, "line")).toBe(4);
    expect(svg).toContain(`<rect x="${CW / 2}" y="${CH / 2}" width="${6 * CW}" height="${2 * CH}" rx="0" fill="#eee"/>`);
    expect(svg).toContain(`<text x="${3.5 * CW}" y="${1.5 * CH}" dy="0.35em" text-anchor="middle" fill="#222">API</text>`);
  });

  it("leaves a box unfilled when the style fills none, and a box that holds another", () => {
    expect(drawingSvg(box, { ...theme, fill: "none" })).not.toContain("<rect");
    const nested = "┌───────┐\n│ ┌───┐ │\n│ │ A │ │\n│ └───┘ │\n└───────┘\n";
    expect(count(drawingSvg(nested, theme), "rect")).toBe(1);
  });

  it("rounds a box's corners in a style that has them", () => {
    const svg = drawingSvg(box, { ...theme, radius: 3 });
    expect(count(svg, "path")).toBe(4);
    expect(svg).toContain('rx="3"');
  });

  it("makes a bar one shape, however many blocks, with its part block at the end", () => {
    const svg = drawingSvg("A │████▌ 4.5\n", theme);
    expect(svg).toContain(`<rect x="${3 * CW}" y="${n(CH * 0.12)}" width="${4.5 * CW}" height="${n(CH * 0.76)}" fill="#00f"/>`);
    expect(count(svg, "rect")).toBe(1);
  });

  it("draws an arrowhead up to the line it points at, with its line under it", () => {
    const svg = drawingSvg("├──▶┤\n", theme);
    // The point is at the middle of the last cell, where that line stands,
    // and the arrow's line runs on into the base of its head.
    expect(svg).toContain(`<path d="M${4.5 * CW} ${CH / 2}L`);
    expect(svg).toContain(`<path d="M${3 * CW} ${CH / 2}L${4.5 * CW - 8} ${CH / 2}"`);
  });

  it("keeps words that are columns apart, and left where they were", () => {
    const svg = drawingSvg("Postgres   120 ms\nMySQL      95 ms\n", theme);
    expect(svg).toContain(`<text x="0" y="${CH / 2}" dy="0.35em">Postgres</text>`);
    expect(svg).toContain(`<text x="${11 * CW}" y="${CH / 2}" dy="0.35em">120 ms</text>`);
    expect(svg).toContain(`<text x="${11 * CW}" y="${1.5 * CH}" dy="0.35em">95 ms</text>`);
  });

  it("sets a character it doesn't know as text, and escapes what it sets", () => {
    const svg = drawingSvg("a <b> ⇒ c\n", theme);
    expect(svg).toContain(">a &lt;b&gt; ⇒ c</text>");
  });

  it("draws marks in a filled box in the colour of its words", () => {
    const svg = drawingSvg("┌───┐\n│ ● │\n└───┘\n", theme);
    expect(svg).toContain('r="3.2" fill="#222"');
  });

  it("keeps a row of marks with no letters in their own cells", () => {
    const svg = drawingSvg("ab  ~~\n", theme);
    expect(svg).toContain(`<text x="${4.5 * CW}" y="${CH / 2}" dy="0.35em" text-anchor="middle">~</text>`);
    expect(svg).toContain(`<text x="${5.5 * CW}" y="${CH / 2}" dy="0.35em" text-anchor="middle">~</text>`);
  });

  it("draws markers and dashed lines", () => {
    const svg = drawingSvg("●╌╌○\n", theme);
    expect(count(svg, "circle")).toBe(2);
    expect(svg).toContain("stroke-dasharray");
  });
});

function n(v: number) {
  return String(Math.round(v * 100) / 100);
}
