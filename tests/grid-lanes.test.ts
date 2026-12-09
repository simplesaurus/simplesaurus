import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { diagramWarnings, render } from "../src/diagrams/render";
import { diagramInWords } from "../src/diagrams/in-words";
import { plainArt } from "../src/diagrams/ascii";
import { strWidth } from "../src/diagrams/canvas";
import { GRID_MAX_WIDTH } from "../src/diagrams/grid";
import { LANES_WIDTH, readLanes } from "../src/diagrams/lanes";
import { MARKS, readMark } from "../src/diagrams/marks";
import { RUNS } from "./gen/runs";

const width = (art: string) => Math.max(0, ...art.split("\n").map(strWidth));

describe("status marks", () => {
  it("reads a status word at the start of a piece of text, and leaves the rest", () => {
    expect(readMark("failed 65/67")).toMatchObject({ word: "failed", rest: "65/67", mark: { glyph: "✗" } });
    expect(readMark("Merged: CI")).toMatchObject({ word: "Merged", rest: "CI", mark: { glyph: "✓" } });
    expect(readMark("-")).toMatchObject({ rest: "", mark: { name: "not run" } });
    expect(readMark("12:24")).toEqual({ mark: null, word: "", rest: "12:24" });
    expect(readMark("donezo")).toEqual({ mark: null, word: "", rest: "donezo" });
  });

  it("no word gives two marks, and every mark is one cell wide with a plain character", () => {
    const words = MARKS.flatMap((m) => m.words);
    expect(new Set(words).size).toBe(words.length);
    for (const m of MARKS) {
      expect(strWidth(m.glyph)).toBe(1);
      expect(plainArt(m.glyph)).toBe(m.plain);
    }
  });
});

describe("grid", () => {
  const src = "x: 5b3540be, 2a0492d9\nUnit tests: done 76, done 76\nFile tasks: failed 65/67, -\nAIT: waiting disk full, done";

  it("lines cells up under their columns, marks drawn, with a key", () => {
    const art = render("grid", src);
    const rows = art.split("\n");
    expect(rows[0]).toMatch(/^\s+5b3540be\s+2a0492d9$/);
    expect(rows[1]).toMatch(/^\s+─{8,}\s+─{8,}$/);
    expect(rows[3]).toMatch(/^File tasks\s+✗ 65\/67\s+·$/);
    // Every cell starts in its column's first character.
    const at = rows[0]!.indexOf("2a0492d9");
    for (const r of rows.slice(2, 5)) expect(r[at - 1]).toBe(" ");
    expect(rows[2]!.slice(at)).toBe("✓ 76");
    expect(rows.at(-1)).toBe("✓ done   ✗ failed   ◌ waiting   · not run");
  });

  it("names a mark in its key as it was written", () => {
    expect(render("grid", "x: Live?\nStatus line: yes\nHooks: no").split("\n").at(-1)).toBe("✓ yes   ✗ no");
  });

  it("takes | between cells that hold commas", () => {
    expect(render("grid", "x: Run\nAIT: done 15,768 passed | failed 1")).toContain("✓ 15,768 passed");
  });

  it("says what is wrong", () => {
    expect(diagramWarnings("grid", "x: a, b\nRow: done").join(" ")).toContain("“Row” has 1 cells for 2 columns");
    expect(diagramWarnings("grid", "x: a").join(" ")).toContain("No rows");
    const wide = `x: ${Array.from({ length: 9 }, (_, i) => `column ${i}`).join(", ")}\nR: ${Array.from({ length: 9 }, () => "done").join(", ")}`;
    expect(diagramWarnings("grid", wide).join(" ")).toContain(`more than ${GRID_MAX_WIDTH}`);
  });

  it("in plain English, counts each status and reads every cell", () => {
    expect(diagramInWords("grid", src)).toBe(
      "Grid of 3 rows by 2 columns. 3 done, 1 failed, 1 waiting and 1 not run. Unit tests: 5b3540be done, 76; 2a0492d9 done, 76. File tasks: 5b3540be failed, 65/67; 2a0492d9 not run. AIT: 5b3540be waiting, disk full; 2a0492d9 done.",
    );
  });
});

describe("lanes", () => {
  const day = "x: 10:00-13:30\nPlanning: 10:05-10:30, 13:00-13:20\nBuild: 10:30-11:45\nReview: 11:45-12:30 waiting, 12:30 done\nnow: 13:10";

  it("draws each lane's spans along one time axis, with ticks and now", () => {
    const art = render("lanes", day);
    const rows = art.split("\n");
    expect(rows[0]).toMatch(/^\s+10:00\s+.*13:30$/);
    const at10 = rows[0]!.indexOf("10:00");
    const at1330 = rows[0]!.indexOf("13:30");
    const col = (min: number) => at10 + Math.round((min / 210) * (at1330 - at10));
    // Build runs from 10:30 to 11:45.
    const build = rows[2]!;
    expect(build.startsWith("Build")).toBe(true);
    expect(build[col(30)]).toBe("█");
    expect(build[col(104)]).toBe("█");
    expect(build[col(112)]).not.toBe("█");
    // A waiting span is light, a point its mark.
    expect(rows[3]).toContain("░");
    expect(rows[3]).toContain("✓");
    expect(rows.find((r) => r.includes("▲"))!.indexOf("▲")).toBe(col(190));
    expect(art).toContain("now 13:10");
    expect(rows.at(-1)).toBe("✓ done   ◌ waiting");
  });

  it("writes a point's label beside it where the lane is empty", () => {
    const art = render("lanes", "x: 11:40-12:40\nDM-5714: 11:47 push, 12:39 rebase");
    expect(art).toMatch(/● push/);
    expect(art).toMatch(/rebase ●/);
  });

  it("reads dates and plain numbers, and ticks months on the 1st", () => {
    const dates = render("lanes", "Spike: 2026-09-01-2026-09-20\nBuild: 2026-09-21-2026-11-10\nnow: 2026-10-20");
    expect(dates.split("\n")[0]).toMatch(/2026-09-01\s+2026-10-01\s+2026-11-01/);
    expect(dates).toContain("now 2026-10-20");
    expect(render("lanes", "A: 1-5, 7\nB: 3-9")).toMatch(/^\s+1\s+2\s+3/);
  });

  it("says what it can't read", () => {
    const w = diagramWarnings("lanes", "A: 10:00-11:00, soon\nB: 2026-01-01\nC: 12:00-11:00").join(" ");
    expect(w).toContain("“soon” in “A” isn't a time");
    expect(w).toContain("different kinds");
    expect(w).toContain("ends before it starts");
    expect(diagramWarnings("lanes", "x: 10:00-11:00\nA: 09:00-10:30").join(" ")).toContain("outside x");
    expect(diagramWarnings("lanes", "")).toContain("No lanes: add a line like “Build: 10:05-10:50, 12:40-13:20”.");
  });

  it("in plain English, gives each lane's times and the time in all", () => {
    expect(diagramInWords("lanes", day)).toBe(
      "Lanes chart with 3 lanes. Planning: 10:05 to 10:30, 13:00 to 13:20, 45 min in all. Build: 10:30 to 11:45, 1 h 15 min in all. Review: 11:45 to 12:30 (waiting), at 12:30 (done), 45 min in all. Now is 13:10.",
    );
  });

  it("whatever the spans: fits its width, and every lane and point is drawn", () => {
    const clock = fc.integer({ min: 0, max: 23 * 60 + 59 });
    const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
    const item = fc.oneof(fc.tuple(clock, clock).map(([a, b]) => `${hhmm(Math.min(a, b))}-${hhmm(Math.max(a, b))}`), clock.map((a) => `${hhmm(a)} done`));
    const lane = fc.tuple(fc.stringMatching(/^[A-Za-z][A-Za-z0-9 ]{0,14}[A-Za-z0-9]$/), fc.array(item, { minLength: 1, maxLength: 4 }));
    fc.assert(
      fc.property(fc.uniqueArray(lane, { minLength: 1, maxLength: 8, selector: (l) => l[0].trim() }), fc.option(clock), (lanes, now) => {
        const src = [...lanes.map(([n, items]) => `${n}: ${items.join(", ")}`), ...(now === null ? [] : [`now: ${hhmm(now)}`])].join("\n");
        const art = render("lanes", src);
        expect(width(art)).toBeLessThanOrEqual(LANES_WIDTH);
        const rows = art.split("\n");
        for (const lane of readLanes(src).lanes) {
          const row = rows.find((r) => r.startsWith(`${lane.name} `))!;
          expect(row).toBeDefined();
          if (lane.items.some((i) => i.to === null)) expect(row).toContain("✓");
        }
        if (now !== null) expect(art).toContain(`now ${hhmm(now)}`);
      }),
      { numRuns: Math.min(RUNS, 300) },
    );
  });
});
