// Generated diagram sources, for laws about drawing (src/diagrams/): each
// kind's source as people and agents write it, put together at random. A
// generator gives the source and what went into it (the boxes, the labels),
// so a law can check the drawing against what was meant, not against a
// second reading of the source.
import fc from "fast-check";

/** Words of plain letters and the punctuation every kind's syntax allows. */
const plainWord = fc.constantFrom("api", "Worker", "queue", "Postgres", "src", "x", "DB", "hit?", "S3", "bucket", "v2.1", "a-b", "(beta)", "README.md", "100%", "it's", "a.b.c", "key=value", "auth/", "Query", "Idle");
/** Words that are wider or narrower than their count of characters: accents
 *  (one written as a letter and a joining mark), Chinese, Japanese and
 *  Korean (two columns each), an emoji (two), and marks of one column. */
const wideWord = fc.constantFrom("Ünïcode", "café", "café", "naïve", "日本語", "データ", "한글", "😀", "🔥", "—", "ⅷ", "→");
const word = fc.oneof({ weight: 5, arbitrary: plainWord }, { weight: 1, arbitrary: wideWord });

/** One to `max` words with single spaces between. */
const words = (max: number, min = 1) => fc.array(word, { minLength: min, maxLength: max }).map((a) => a.join(" "));

/** A name for a box, a participant, an item: one to three words. */
export const label = words(3);
/** Text on an arrow or after a date: any words, and some with a colon in
 *  them, which only the first colon and space of a line may split. */
const text = (max = 4) => fc.oneof({ weight: 6, arbitrary: words(max) }, { weight: 1, arbitrary: fc.constantFrom("re: x", "POST /mask", "202 Accepted", "a: b: c", "yes", "no") });

// ------------------------------------------------------- flow and state

export interface Arrows {
  source: string;
  /** The names of the boxes, each once, in the order first written. */
  boxes: string[];
  /** Each labelled arrow as written: between which boxes, and its label. */
  labels: { from: string; to: string; label: string }[];
  /** A state machine's "[*] -> A" and "A -> [*]". */
  start: boolean;
  end: boolean;
}

/** A flowchart (or, with `states`, a state machine): lines of one box
 *  alone, an arrow, or a chain of arrows, the last one sometimes labelled. */
export function arrows(states: boolean): fc.Arbitrary<Arrows> {
  const START = -1;
  const END = -2;
  return fc
    .uniqueArray(label, { minLength: 1, maxLength: 6 })
    .chain((names) => {
      const box = fc.nat({ max: names.length - 1 });
      const chain = fc.tuple(fc.array(box, { minLength: 1, maxLength: 4 }), fc.option(text(3), { nil: "" }), states ? fc.constantFrom("", "", "", "start", "end") : fc.constant("")).map(([path, lbl, star]) => ({
        path: star === "start" ? [START, ...path] : star === "end" ? [...path, END] : path,
        label: lbl,
      }));
      return fc.tuple(fc.constant(names), fc.array(chain, { minLength: 1, maxLength: 7 }));
    })
    .map(([names, chains]) => {
      const name = (i: number) => (i < 0 ? "[*]" : (names[i] ?? ""));
      const boxes: string[] = [];
      const labels: Arrows["labels"] = [];
      const lines = chains.map(({ path, label: lbl }) => {
        for (const i of path) if (i >= 0 && !boxes.includes(name(i))) boxes.push(name(i));
        const [from, to] = [path.at(-2), path.at(-1)];
        // Only an arrow has a label: a box alone on its line is all name.
        const labelled = from !== undefined && to !== undefined && lbl !== "";
        if (labelled) labels.push({ from: name(from), to: name(to), label: lbl });
        return path.map(name).join(" -> ") + (labelled ? `: ${lbl}` : "");
      });
      return { source: lines.join("\n"), boxes, labels, start: chains.some((c) => c.path[0] === START), end: chains.some((c) => c.path.at(-1) === END) };
    });
}

// -------------------------------------------------------------- sequence

export interface Sequence {
  /** With every participant listed first, as a drawing is read back. */
  source: string;
  /** The messages alone: columns follow the first mention. */
  bare: string;
  people: string[];
  messages: { from: string; to: string; text: string; dashed: boolean }[];
}

export const sequence: fc.Arbitrary<Sequence> = fc
  .uniqueArray(label, { minLength: 1, maxLength: 4 })
  .chain((people) => {
    const who = fc.nat({ max: people.length - 1 });
    const message = fc.record({ from: who, to: who, text: fc.option(text(), { nil: "" }), dashed: fc.boolean() });
    return fc.tuple(fc.constant(people), fc.array(message, { minLength: 0, maxLength: 8 }));
  })
  .map(([people, ms]) => {
    const messages = ms.map((m) => ({ ...m, from: people[m.from] ?? "", to: people[m.to] ?? "" }));
    const bare = messages.map((m) => `${m.from} ${m.dashed ? "..>" : "->"} ${m.to}${m.text ? `: ${m.text}` : ""}`).join("\n");
    return { source: [...people.map((p) => `participant ${p}`), ...(bare ? [bare] : [])].join("\n"), bare, people, messages };
  });

// ------------------------------------------------------------------ tree

export interface Tree {
  /** Two spaces a level. */
  source: string;
  /** The same tree as people type it: tabs, wider indents, list bullets. */
  loose: string;
  items: { depth: number; text: string }[];
}

export const tree: fc.Arbitrary<Tree> = fc
  .tuple(
    fc.array(fc.tuple(fc.nat({ max: 5 }), label), { minLength: 1, maxLength: 12 }),
    fc.constantFrom("  ", "    ", "\t", "   "),
    fc.constantFrom("", "- ", "* "),
  )
  .map(([raw, indent, bullet]) => {
    // Each line is at most one level deeper than the line above it.
    const items: Tree["items"] = [];
    for (const [d, t] of raw) items.push({ depth: Math.min(d, (items.at(-1)?.depth ?? -1) + 1), text: t });
    return {
      source: items.map((i) => "  ".repeat(i.depth) + i.text).join("\n"),
      loose: items.map((i) => indent.repeat(i.depth) + bullet + i.text).join("\n"),
      items,
    };
  });

// ---------------------------------------------------------------- layers

export interface Layers {
  source: string;
  rows: string[][];
}

/** Layers, some split into boxes side by side. A box may be named "#7":
 *  its line then starts with "|", as a line starting "#" is a comment. */
export const layers: fc.Arbitrary<Layers> = fc.array(fc.array(fc.oneof({ weight: 9, arbitrary: label }, { weight: 1, arbitrary: fc.constant("#7") }), { minLength: 1, maxLength: 4 }), { minLength: 1, maxLength: 5 }).map((rows) => ({
  source: rows.map((r) => (r[0]?.startsWith("#") ? "| " : "") + r.join(" | ")).join("\n"),
  rows,
}));

// ------------------------------------------------ timelines, down and across

export interface Timeline {
  source: string;
  events: { when: string; what: string }[];
  /** "now: 2.4" (the timeline across only), as written; null for none. */
  now: string | null;
}

const when = fc.oneof({ weight: 3, arbitrary: fc.constantFrom("2026-09", "Q1", "Week 3", "v1.0", "Day 1", "Jan 2027", "09:30") }, { weight: 1, arbitrary: label });
const event = fc.record({ when, what: fc.oneof({ weight: 5, arbitrary: text() }, { weight: 1, arbitrary: fc.constant("") }) });
const eventLines = (events: Timeline["events"]) => events.map((e) => (e.what ? `${e.when}: ${e.what}` : e.when));

export const timeline: fc.Arbitrary<Timeline> = fc.array(event, { minLength: 1, maxLength: 6 }).map((events) => ({ source: eventLines(events).join("\n"), events, now: null }));

/** A timeline across, half of them with a "now" on or off its ends. */
export const events: fc.Arbitrary<Timeline> = fc
  .tuple(fc.array(event, { minLength: 1, maxLength: 6 }), fc.option(fc.tuple(fc.integer({ min: -50, max: 750 }), fc.nat({ max: 2 })), { nil: null }))
  .map(([list, at]) => {
    const now = at ? (at[0] / 100).toFixed(at[1]) : null;
    return { source: [...eventLines(list), ...(now === null ? [] : [`now: ${now}`])].join("\n"), events: list, now };
  });

// ---------------------------------------------------------------- charts

/** A number as people write one, with its value. */
const number = fc.oneof(
  fc.nat({ max: 2000 }).map((n) => ({ written: String(n), value: n })),
  fc.tuple(fc.nat({ max: 500 }), fc.integer({ min: 1, max: 99 })).map(([a, b]) => ({ written: `${a}.${String(b).padStart(2, "0")}`, value: Number(`${a}.${String(b).padStart(2, "0")}`) })),
  fc.constantFrom({ written: "1,000", value: 1000 }, { written: "1_000", value: 1000 }, { written: "12,345.5", value: 12345.5 }, { written: "2e3", value: 2000 }, { written: "0.001", value: 0.001 }, { written: "1,5", value: 1.5 }, { written: "0", value: 0 }, { written: "-5", value: -5 }),
);

export interface Bars {
  source: string;
  rows: { label: string; written: string; value: number; unit: string }[];
}

export const bars: fc.Arbitrary<Bars> = fc
  .array(fc.record({ label: fc.oneof({ weight: 8, arbitrary: label }, { weight: 1, arbitrary: fc.constantFrom("Ratio 1:2", "p95: read") }), number, unit: fc.constantFrom("", "", "ms", "MB/s", "%", "µs", "req per s") }), { minLength: 1, maxLength: 7 })
  .map((rows) => {
    const flat = rows.map((r) => ({ label: r.label, written: r.number.written, value: r.number.value, unit: r.unit }));
    return { source: flat.map((r) => `${r.label}: ${r.written}${r.unit ? ` ${r.unit}` : ""}`).join("\n"), rows: flat };
  });

export interface Progress {
  source: string;
  rows: { label: string; text: string; done: number }[];
}

const progressValue = fc.oneof(
  fc.integer({ min: -10, max: 130 }).map((n) => ({ text: `${n}%`, done: n / 100 })),
  fc.tuple(fc.nat({ max: 12 }), fc.nat({ max: 10 }), fc.constantFrom("", " tasks", " 日")).map(([a, b, unit]) => ({ text: `${a}/${b}${unit}`, done: b > 0 ? a / b : 0 })),
  fc.tuple(fc.nat({ max: 12 }), fc.integer({ min: 1, max: 10 })).map(([a, b]) => ({ text: `${a} of ${b} pages`, done: a / b })),
  fc.nat({ max: 120 }).map((n) => ({ text: String(n), done: n / 100 })),
);

export const progress: fc.Arbitrary<Progress> = fc.array(fc.tuple(label, progressValue), { minLength: 1, maxLength: 6 }).map((rows) => {
  const flat = rows.map(([l, v]) => ({ label: l, ...v }));
  return { source: flat.map((r) => `${r.label}: ${r.text}`).join("\n"), rows: flat };
});

export interface Lines {
  source: string;
  xs: string[];
  /** Each series' values as written ("" a gap), one for each x. */
  series: { name: string; values: string[] }[];
}

const xLabels = fc.oneof(
  fc.integer({ min: 1, max: 9 }).map((n) => Array.from({ length: n }, (_, i) => String(2 ** i))),
  fc.integer({ min: 1, max: 9 }).map((n) => ["Jan", "Feb", "March", "Apr", "May", "June", "Q3", "2027-01", "日"].slice(0, n)),
);
const yValue = fc.oneof({ weight: 8, arbitrary: fc.integer({ min: -20, max: 400 }).map((n) => String(n / 4)) }, { weight: 1, arbitrary: fc.constantFrom("1e3", "0", "-0.5", "1000000") });

// (A series named "x" would be the x values.)
const seriesName = label.filter((n) => !/^x$/i.test(n));

export const lines: fc.Arbitrary<Lines> = xLabels
  .chain((xs) => {
    // (A gap is never last: values left off the end are not a gap.)
    const values = fc.array(fc.oneof({ weight: 9, arbitrary: yValue }, { weight: 1, arbitrary: fc.constant("") }), { minLength: xs.length, maxLength: xs.length }).filter((v) => v.at(-1) !== "" && v.some((y) => y !== ""));
    return fc.tuple(fc.constant(xs), fc.uniqueArray(seriesName, { minLength: 1, maxLength: 4 }).chain((names) => fc.tuple(...names.map((name) => values.map((vs) => ({ name, values: vs }))))));
  })
  .map(([xs, series]) => ({ source: [`x: ${xs.join(", ")}`, ...series.map((s) => `${s.name}: ${s.values.join(", ")}`)].join("\n"), xs, series }));

// ------------------------------------------------------------ any source

/** Lines nobody meant as a diagram: every kind's marks loose among words,
 *  blanks and comments. A renderer must still give a drawing, or nothing. */
export const anySource: fc.Arbitrary<string> = fc
  .array(
    fc.array(fc.oneof({ weight: 3, arbitrary: word }, { weight: 3, arbitrary: fc.constantFrom("->", "..>", ":", ": ", "|", "#", "[*]", "now: 2.4", "now:", "x:", "participant", "-", "*", "  ", "\t", "1", "2.5", "3/5", "60%", ",", "", "-->", "<-", "│", "●") }), { maxLength: 7 }).map((a) => a.join(" ")),
    { maxLength: 8 },
  )
  .map((ls) => ls.join("\n"));
