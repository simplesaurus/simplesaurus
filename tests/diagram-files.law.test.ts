// Laws of diagrams kept in a file (src/diagrams/read-art.ts, format.ts,
// and upgradeCharts and redrawCharts in chart-file.ts). Every diagram is
// kept as its drawing with its source under it. Older files keep a tree,
// layers or timeline diagram as its drawing alone, and the source is read
// back out of the drawing once, to be written under it. So what is read
// must be what was written, and a drawing must never be taken for a source
// that draws something else: that would change a person's diagram when its
// file is written the new way. The oldest files keep every source in a
// hidden block, which must give it back whatever it holds.
// tests/read-art.test.ts and
// tests/chart-file.test.ts check the cases someone thought of; here
// fast-check makes the sources (tests/gen/diagrams.ts) and the documents
// around them. The charts have their own laws (tests/charts.law.test.ts).
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { KINDS, render, type DiagramKind } from "../src/diagrams/render";
import { READABLE, sourceOfArt } from "../src/diagrams/read-art";
import { chartsIn, diagramFence, isPlainKind, redrawCharts, upgradeCharts } from "../src/diagrams/chart-file";
import { RENDERER, hash, makeComment, parseComment } from "../src/diagrams/format";
import { anySource, arrows, bars, events, label, layers, lines, progress, sequence, timeline, tree } from "./gen/diagrams";
import { RUNS } from "./gen/runs";

// Each case draws its diagrams several times, and a document has several.
const fewer = Math.max(20, Math.round(RUNS / 5));

type Drawn = { kind: DiagramKind; source: string };
/** A source of one of the kinds whose drawing is read back, as that
 *  reading writes it (two spaces a level, participants listed first). */
const readable: fc.Arbitrary<Drawn> = fc.oneof(
  tree.map((t) => ({ kind: "tree" as const, source: t.source })),
  layers.map((t) => ({ kind: "layers" as const, source: t.source })),
  timeline.map((t) => ({ kind: "timeline" as const, source: t.source })),
  sequence.map((t) => ({ kind: "sequence" as const, source: t.source })),
);
/** A chart (tests/charts.law.test.ts). */
const chart: fc.Arbitrary<Drawn> = fc.oneof(bars.map((t) => ({ kind: "bar" as const, source: t.source })), progress.map((t) => ({ kind: "progress" as const, source: t.source })), lines.map((t) => ({ kind: "line" as const, source: t.source })));
/** A kind whose drawing isn't read back. */
const hidden: fc.Arbitrary<Drawn> = fc.oneof(arrows(false).map((t) => ({ kind: "flow" as const, source: t.source })), arrows(true).map((t) => ({ kind: "state" as const, source: t.source })));

const paragraph = fc.array(label, { minLength: 1, maxLength: 6 }).map((w) => w.join(" "));
/** A document: paragraphs and diagrams, a blank line between. */
const fileOf = (blocks: string[]) => blocks.join("\n\n") + "\n";

describe("the laws of reading a drawing back", () => {
  it("a tree, layers, timeline or sequence drawing is read back as the source it was drawn from; alone in an older file, it is written once with that source under it", () => {
    fc.assert(
      fc.property(readable, ({ kind, source }) => {
        const art = render(kind, source);
        expect(sourceOfArt(kind, art)).toBe(source);
        const older = "Before.\n\n```" + kind + "\n" + art + "\n```\n\nAfter.\n";
        const today = `Before.\n\n${diagramFence(kind, source)}\n\nAfter.\n`;
        // (Lines that read back as themselves, a tree of one name, have nothing drawn: left as they are.)
        expect([redrawCharts(older), redrawCharts(today)]).toEqual([art === source ? older : today, today]);
      }),
      { numRuns: fewer },
    );
  });

  it("a timeline across is read back with its events as written, and a now that draws the line to the same place", () => {
    fc.assert(
      fc.property(events, ({ source, events: wanted, now }) => {
        const art = render("events", source);
        const back = sourceOfArt("events", art);
        const at = Number(now);
        // (A date with nothing happening is read with its colon: it draws the same.)
        expect(back?.split("\n").filter((l) => !l.startsWith("now: "))).toEqual(wanted.map((e) => `${e.when}: ${e.what}`.trimEnd()));
        expect(render("events", back ?? "")).toBe(art);
        // A now on an event is read as that event; at the end or past it, as none.
        if (now !== null && Number.isInteger(at) && at >= 1 && at < wanted.length) expect(back?.split("\n").at(-1)).toBe(`now: ${at}`);
        if (now === null || at >= wanted.length) expect(back).not.toContain("now: ");
      }),
      { numRuns: RUNS },
    );
  });

  it("a drawing changed by hand is read as a source only if that source draws it exactly as it now is: otherwise it is not read, and alone in an older file it is left exactly as it is", () => {
    const change = fc.tuple(fc.nat(), fc.constantFrom(" ", "x", "│", "─", "└", "●", "◆", "▶", "\n", ""));
    fc.assert(
      fc.property(fc.oneof(readable, events.map((t) => ({ kind: "events" as const, source: t.source }))), fc.array(change, { minLength: 1, maxLength: 3 }), ({ kind, source }, changes) => {
        const chars = [...render(kind, source)];
        for (const [at, put] of changes) chars.splice(at % (chars.length + 1), 1, put);
        const art = chars.join("");
        const back = sourceOfArt(kind, art);
        if (back !== null) expect(render(kind, back)).toBe(art);
        // (A drawing that ends its own code block isn't one block in a file.)
        if (art.includes("```") || !art.trim() || art !== art.replace(/^\n+|\n+$/g, "")) return;
        const older = "Before.\n\n```" + kind + "\n" + art + "\n```\n\nAfter.\n";
        const now = redrawCharts(older);
        if (back === null || back === art) expect(now).toBe(older);
        else expect(chartsIn(now).map((c) => [c.sourced, c.art, render(c.kind, c.source)])).toEqual([[true, art, art]]);
        expect(redrawCharts(now)).toBe(now);
      }),
      { numRuns: fewer },
    );
  });

  it("a flowchart or state machine is never read back: its drawing alone in a file, with no source line, isn't a diagram and is left exactly as it is", () => {
    fc.assert(
      fc.property(hidden, ({ kind, source }) => {
        const art = render(kind, source);
        expect([READABLE.includes(kind), isPlainKind(kind), sourceOfArt(kind, art)]).toEqual([false, false, null]);
        const md = "Before.\n\n```" + kind + "\n" + art + "\n```\n\nAfter.\n";
        expect([chartsIn(md), redrawCharts(md)]).toEqual([[], md]);
      }),
      { numRuns: fewer },
    );
  });
});

describe("the laws of a diagram's hidden source", () => {
  it("whatever the source, the hidden block gives back its kind, the source and the drawing's hash, and says which renderer drew it; nothing in a source ends the block early", () => {
    fc.assert(
      fc.property(fc.constantFrom(...KINDS.map((k) => k.kind)), anySource, (kind, source) => {
        const art = render(kind, source);
        const block = makeComment(kind, art, source);
        expect(parseComment(block)).toEqual({ kind, hash: hash(art), source: source.trimEnd(), renderer: RENDERER });
        expect([/^[0-9a-f]{8}$/.test(hash(art)), block.indexOf("-->")]).toEqual([true, block.length - 3]);
      }),
      { numRuns: RUNS },
    );
  });

  it("a file in the oldest form (every drawing in a text block, its source hidden) is written in today's form, with nothing hidden: every kind's source under its drawing, a line chart's too, with no table; doing it again, or drawing them again, changes nothing", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(paragraph, readable, chart, hidden), { minLength: 1, maxLength: 5 }), (blocks) => {
        const diagrams = blocks.filter((b) => typeof b !== "string");
        const old = (d: Drawn) => "```text\n" + render(d.kind, d.source) + "\n```";
        const comment = (d: Drawn) => makeComment(d.kind, render(d.kind, d.source), d.source);
        const before = fileOf([...blocks.map((b) => (typeof b === "string" ? b : old(b))), ...diagrams.map(comment)]);
        const inView = (d: Drawn) => "```" + d.kind + "\n" + render(d.kind, d.source) + "\n── source ──\n" + d.source.replace(/\n+$/, "") + "\n```";
        const after = fileOf(blocks.map((b) => (typeof b === "string" ? b : inView(b))));
        expect([upgradeCharts(before), upgradeCharts(after), redrawCharts(after)]).toEqual([after, after, after]);
      }),
      { numRuns: fewer },
    );
  });

  it("a file in the oldest form whose drawings were changed since (by hand, or by an older renderer) keeps each drawing as it was when its source is put under it, and drawing them again makes each what its source draws", () => {
    fc.assert(
      fc.property(fc.array(fc.oneof(paragraph, readable, chart, hidden), { minLength: 1, maxLength: 5 }), (blocks) => {
        const diagrams = blocks.filter((b) => typeof b !== "string");
        const changed = (d: Drawn) => render(d.kind, d.source) + "\n(changed)";
        const before = fileOf([...blocks.map((b) => (typeof b === "string" ? b : "```text\n" + changed(b) + "\n```")), ...diagrams.map((d) => makeComment(d.kind, changed(d), d.source))]);
        const kept = fileOf(blocks.map((b) => (typeof b === "string" ? b : "```" + b.kind + "\n" + changed(b) + "\n── source ──\n" + b.source.replace(/\n+$/, "") + "\n```")));
        const today = fileOf(blocks.map((b) => (typeof b === "string" ? b : diagramFence(b.kind, b.source))));
        expect([upgradeCharts(before), redrawCharts(kept), redrawCharts(today)]).toEqual([kept, today, today]);
      }),
      { numRuns: fewer },
    );
  });
});
