import { describe, expect, it } from "vitest";
import { render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";
import { plainArt } from "../src/diagrams/ascii";
import { readBoxMark } from "../src/diagrams/marks";

const stack = "ferrobase !18 {merged} -> !4401 DM-5718 {here: approved}\n!4401 DM-5718 -> automation !1676 {draft}\n!4401 DM-5718 -> !4409 DM-5910 {conflict}";

describe("marks on boxes", () => {
  it("reads a status in braces after a box's name, and leaves other braces in the name", () => {
    expect(readBoxMark("!4401 {failed: CI}")).toMatchObject({ name: "!4401", marked: { word: "failed", rest: "CI" } });
    expect(readBoxMark("Config {json}")).toEqual({ name: "Config {json}", marked: null });
    expect(readBoxMark("{done}")).toEqual({ name: "{done}", marked: null });
  });

  it("draws a box's mark before its name, the note after it, and a key underneath", () => {
    const art = render("flow", stack);
    expect(art).toContain("│ ✓ ferrobase !18 │");
    expect(art).toContain("│ ✗ !4409 DM-5910 │");
    expect(art.split("\n").at(-1)).toBe("✓ merged   ✗ conflict   ◌ draft   ▶ here");
  });

  it("is one box whether or not each mention has the mark, and the last mark given counts", () => {
    const art = render("flow", "A {waiting} -> B\nB -> A {done}");
    expect(art.match(/ A /g)).toHaveLength(1);
    expect(art).toContain("✓ A");
    expect(art).not.toContain("◌");
  });

  it("draws where you are with a double border, single where arrows meet it", () => {
    const art = render("flow", stack);
    expect(art).toContain("║ ▶ !4401 DM-5718 · approved ║");
    expect(art).toMatch(/╔═+╗/);
    expect(art).toMatch(/╚═+╤═+╝/);
    expect(plainArt(art)).toMatch(/'=+\.=+'/);
  });

  it("a colon inside the braces isn't the arrow's label", () => {
    const art = render("state", "Idle -> Busy {failed: CI}: start");
    expect(art).toContain("✗ Busy · CI");
    expect(art).toContain("start");
  });

  it("drawings without marks are as before", () => {
    expect(render("flow", "Request -> Cache hit?\nCache hit? -> Return cached: yes")).not.toMatch(/✓|✗|◌|▶|\n\n/);
  });

  it("in plain English, says each box's status and where you are", () => {
    expect(diagramInWords("flow", stack)).toBe(
      "Flowchart with 4 steps. ferrobase !18 goes to !4401 DM-5718. !4401 DM-5718 goes to automation !1676. !4401 DM-5718 goes to !4409 DM-5910. ferrobase !18: merged. automation !1676: draft. !4409 DM-5910: conflict. You are here: !4401 DM-5718 (approved).",
    );
  });
});
