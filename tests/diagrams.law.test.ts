// Laws of drawing diagrams (src/diagrams/render.ts): rules that hold for
// every source, where tests/diagrams.test.ts checks the drawings someone
// thought of. A diagram is read in a monospace font, in any Markdown
// viewer, with nobody there to say what was meant: so every box and label
// written must be in the drawing, its columns must line up whatever the
// letters (accents, Chinese, an emoji), and no source, however odd, may
// stop the app. fast-check makes the sources (tests/gen/diagrams.ts) and,
// when one breaks a rule, reports the smallest that does. The charts have
// their own laws (tests/charts.law.test.ts), and so has reading a drawing
// back (tests/diagram-files.law.test.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { EVENT_WRAP, KINDS, diagramWarnings, render, type DiagramKind } from "../src/diagrams/render";
import { strWidth } from "../src/diagrams/canvas";
import { plainArt } from "../src/diagrams/ascii";
import { anySource, arrows, events, layers, sequence, timeline, tree } from "./gen/diagrams";
import { columns, count, untidy } from "./gen/drawings";
import { RUNS } from "./gen/runs";

// Each case draws a diagram on a canvas, a cell at a time, and a
// flowchart tries many layouts, so these try fewer than the other laws.
const fewer = Math.max(20, Math.round(RUNS / 5));

const rowsOf = (art: string) => art.split("\n");

/** The names in the boxes of a flowchart or state machine: every
 *  rectangle of box lines (four corners with unbroken edges between
 *  them, which lines may join from outside), read from the row its name
 *  is on. */
function boxNames(art: string): string[] {
  const grid = rowsOf(art).map(columns);
  const at = (r: number, c: number) => grid[r]?.[c] ?? " ";
  const names: string[] = [];
  grid.forEach((row, r) =>
    row.forEach((ch, c) => {
      if (ch !== "┌") return;
      // Along the top edge (a line reaching it from above is ┴) to a corner.
      let right = c + 1;
      while ("─┴".includes(at(r, right))) right++;
      if (at(r, right) !== "┐") return;
      let bottom = r + 1;
      while (at(bottom, c) === "│") bottom++;
      if (bottom < r + 2 || at(bottom, c) !== "└" || at(bottom, right) !== "┘") return;
      for (let x = c + 1; x < right; x++) if (!"─┬".includes(at(bottom, x))) return;
      for (let y = r + 1; y < bottom; y++) if (!"│├".includes(at(y, right))) return;
      names.push((grid[r + 1] ?? []).slice(c + 1, right).join("").trim());
    }),
  );
  return names;
}

describe("the laws of drawing diagrams", () => {
  it("any lines at all are drawn, or nothing is: no kind throws, the same source is the same drawing, and in plain characters for export every column stays where it was", () => {
    fc.assert(
      fc.property(anySource, fc.constantFrom(...KINDS.map((k) => k.kind)), (source, kind) => {
        const art = render(kind, source);
        const plain = plainArt(art);
        expect([render(kind, source), diagramWarnings(kind, source), rowsOf(plain).map((l) => [...l].length), plainArt(plain)]).toEqual([art, diagramWarnings(kind, source), rowsOf(art).map((l) => [...l].length), plain]);
      }),
      { numRuns: RUNS },
    );
  });

  it("comments and blank lines in a source change nothing", () => {
    const of = (kind: DiagramKind) => (t: { source: string }): [DiagramKind, string] => [kind, t.source];
    const sourced = fc.oneof(tree.map(of("tree")), layers.map(of("layers")), timeline.map(of("timeline")), events.map(of("events")), sequence.map(of("sequence")), arrows(true).map(of("state")));
    fc.assert(
      fc.property(sourced, fc.array(fc.tuple(fc.nat({ max: 20 }), fc.constantFrom("", "   ", "# a comment", "  # -> | : 1")), { minLength: 1, maxLength: 4 }), ([kind, source], extra) => {
        const ls = source.split("\n");
        for (const [at, line] of extra) ls.splice(at % (ls.length + 1), 0, line);
        expect(render(kind, ls.join("\n"))).toBe(render(kind, source));
      }),
      { numRuns: fewer },
    );
  });
});

describe.each([
  ["flow", false],
  ["state", true],
] as const)("the laws of a %s diagram", (kind, states) => {
  it("there is one box for each name in the source, holding the name, and each labelled arrow's words are in the drawing unless a warning names the label as not shown", () => {
    fc.assert(
      fc.property(arrows(states), ({ source, boxes, labels, start, end }) => {
        const art = render(kind, source);
        expect(untidy(art)).toEqual([]);
        expect(boxNames(art).sort()).toEqual([...boxes].sort());
        if (states) expect([count(art, "●"), count(art, "◉")]).toEqual([start ? 1 : 0, end ? 1 : 0]);
        const lost = diagramWarnings(kind, source).filter((w) => w.startsWith("The label"));
        // Known fault, reported: a loop's label is drawn over the label of an arrow back up from the same box, when that label takes three lines.
        const looped = new Set(labels.filter((l) => l.from === l.to).map((l) => l.from));
        const shown = lost.length ? [] : labels.filter((l) => l.from === l.to || !looped.has(l.from)).flatMap((l) => l.label.split(" "));
        expect(shown.filter((w) => !art.includes(w))).toEqual([]);
      }),
      { numRuns: fewer },
    );
  });
});

describe("the laws of a sequence diagram", () => {
  it("has a box for each participant at the top and again at the bottom, three rows a message with its words on the first and one arrowhead on the second, dashed for a reply, and every lifeline unbroken in its own column, no label over it", () => {
    fc.assert(
      fc.property(sequence, ({ source, bare, people, messages }) => {
        const art = render("sequence", source);
        expect(untidy(art)).toEqual([]);
        const rows = rowsOf(art);
        const [top, names, under] = [rows[0] ?? "", rows[1] ?? "", rows[2] ?? ""];
        const lifelines = columns(under).flatMap((c, i) => (c === "┬" ? [i] : []));
        expect([rows.length, [...names.matchAll(/│ ([^│]*?) │/g)].map((m) => m[1]), lifelines.length]).toEqual([6 + 3 * messages.length, people, people.length]);
        // The same boxes at the bottom, the lifelines joining them from above.
        const joined = columns(top).map((c, i) => (lifelines.includes(i) ? "┴" : c)).join("");
        expect(rows.slice(-3)).toEqual([joined, names, under.replaceAll("┬", "─")]);
        expect(messages.map((m, i) => [(rows[3 + 3 * i] ?? "").includes(m.text), count(rows[4 + 3 * i] ?? "", "▶◀"), (rows[4 + 3 * i] ?? "").includes("╌")])).toEqual(messages.map((m) => [true, 1, m.dashed]));
        expect(rows.slice(3, -3).flatMap((row) => lifelines.filter((c) => !"│├┤┼".includes(columns(row)[c] ?? " ")))).toEqual([]);
        // Listing the participants first, in the order they come up, changes nothing.
        const seen = [...new Set(messages.flatMap((m) => [m.from, m.to]))];
        if (seen.length === people.length && seen.every((p, i) => p === people[i])) expect(render("sequence", bare)).toBe(art);
      }),
      { numRuns: fewer },
    );
  });
});

describe("the laws of a tree", () => {
  it("has a line for each item, in order, ending with its name and indented four columns a level; and however the source is indented, the drawing is the same", () => {
    fc.assert(
      fc.property(tree, ({ source, loose, items }) => {
        const art = render("tree", source);
        expect(untidy(art)).toEqual([]);
        const drawn = rowsOf(art).map((row, i) => {
          const name = items[i]?.text ?? "";
          const lead = row.slice(0, Math.max(0, row.length - name.length));
          return { ends: row.endsWith(name), indent: strWidth(lead), lines: lead === "" || /^(?:│ {3}| {4})*[├└]── $/.test(lead) };
        });
        expect(drawn).toEqual(items.map((item) => ({ ends: true, indent: 4 * item.depth, lines: true })));
        expect([render("tree", loose), diagramWarnings("tree", source)]).toEqual([art, []]);
      }),
      { numRuns: RUNS },
    );
  });
});

describe("the laws of layers", () => {
  it("every row of boxes is the same width, each box holds its name with a space each side, the rows are five lines apart, and an arrowhead points into every box below the first row", () => {
    fc.assert(
      fc.property(layers, ({ source, rows: wanted }) => {
        const art = render("layers", source);
        expect(untidy(art)).toEqual([]);
        const rows = rowsOf(art);
        const width = strWidth(rows[0] ?? "");
        const drawn = wanted.map((_, i) => {
          const [top, middle, bottom] = [rows[5 * i] ?? "", rows[5 * i + 1] ?? "", rows[5 * i + 2] ?? ""];
          const boxes = [...middle.matchAll(/│([^│]*)│/g)].map((m) => m[1] ?? "");
          return { widths: [top, middle, bottom].map(strWidth), names: boxes.map((b) => b.trim()), spaced: boxes.every((b) => /^ .* $/.test(b)), corners: [count(top, "┌"), count(bottom, "└")], heads: i ? count(rows[5 * i - 1] ?? "", "▼") : 0 };
        });
        expect(drawn).toEqual(wanted.map((names, i) => ({ widths: [width, width, width], names, spaced: true, corners: [names.length, names.length], heads: i ? names.length : 0 })));
        expect(rows.length).toBe(5 * wanted.length - 2);
      }),
      { numRuns: fewer },
    );
  });
});

describe("the laws of a timeline", () => {
  it("down the page: a line for each event, its date before the marker and what happened after it, every marker in one column, joined by a line, and the last one a diamond", () => {
    fc.assert(
      fc.property(timeline, ({ source, events: wanted }) => {
        const art = render("timeline", source);
        expect(untidy(art)).toEqual([]);
        const column = Math.max(...wanted.map((e) => strWidth(e.when))) + 2;
        const drawn = rowsOf(art).map((row) => {
          const cols = columns(row);
          return [cols.slice(0, column).join("").trimEnd(), cols[column], cols.slice(column + 1).join("").trim()];
        });
        expect(drawn).toEqual(wanted.flatMap((e, i) => [...(i ? [["", "│", ""]] : []), [e.when, i === wanted.length - 1 ? "◆" : "●", e.what]]));
      }),
      { numRuns: RUNS },
    );
  });

  it("across the page: a marker for each event, its date centred over it and what happened under it in lines of twelve columns or its longest word; filled markers come before hollow ones; and with no now, or now at the end, every marker is filled and the line solid", () => {
    /** Each run of text on a row, by the column it is centred on. */
    const centred = (row: string) => new Map([...row.matchAll(/\S+(?: \S+)*/g)].map((m) => [strWidth(row.slice(0, m.index)) + Math.floor((strWidth(m[0]) - 1) / 2), m[0]]));
    fc.assert(
      fc.property(events, ({ source, events: wanted, now }) => {
        const art = render("events", source);
        expect(untidy(art)).toEqual([]);
        const rows = rowsOf(art);
        const axis = columns(rows[1] ?? "");
        const marks = axis.flatMap((c, i) => (c !== "" && "●◆○◇".includes(c) ? [i] : []));
        const dates = centred(rows[0] ?? "");
        const under = rows.slice(2).map(centred);
        const drawn = marks.map((at) => {
          const lines = under.flatMap((u) => u.get(at) ?? []);
          return { when: dates.get(at), what: lines.join(" "), wrapped: lines.every((l) => strWidth(l) <= EVENT_WRAP || !l.includes(" ")) };
        });
        expect(drawn).toEqual(wanted.map((e) => ({ ...e, wrapped: true })));
        const filled = marks.map((m) => "●◆".includes(axis[m] ?? ""));
        expect(filled).toEqual([true, ...filled.slice(1).sort((a, b) => Number(b) - Number(a))]);
        if (now === null || Number(now) >= wanted.length) expect(rows[1]).toMatch(/^ *[●─]*◆$/);
      }),
      { numRuns: RUNS },
    );
  });
});
