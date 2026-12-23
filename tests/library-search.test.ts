// What the home page's search can be asked for, and which documents answer
// it: library-search.ts. (Looking inside them is search.rs, tested there.)
import { describe, expect, it, vi } from "vitest";
import { described, emptySearch, isFiltered, isSearching, look, looksInside, matching, spanOf, type Search } from "../src/library-search";
import { inChosen } from "../src/search-folders";
import cases from "./search-folders.json";
import type { Found, SearchQuery } from "../src/bindings";

const asked = (patch: Partial<Search>): Search => ({ ...emptySearch(), ...patch });
const now = new Date(2026, 4, 31, 15, 30);
const at = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min).getTime();
const found = (id: string): Found => ({ id, score: 1, count: 1, excerpts: [] });

describe("dates", () => {
  it("go back an amount of time from now", () => {
    expect(spanOf({ kind: "last", n: 3, unit: "hours" }, now)!.from).toBe(at(2026, 5, 31, 12, 30));
    expect(spanOf({ kind: "last", n: 2, unit: "weeks" }, now)!.from).toBe(now.getTime() - 14 * 86_400_000);
    // A shorter month: its last day.
    expect(spanOf({ kind: "last", n: 3, unit: "months" }, now)!.from).toBe(at(2026, 2, 28, 15, 30));
    expect(spanOf({ kind: "last", n: 1, unit: "years" }, now)!.from).toBe(at(2025, 5, 31, 15, 30));
    expect(spanOf({ kind: "today" }, now)!.from).toBe(at(2026, 5, 31));
  });

  it("have no limit while an amount or a day is still being typed", () => {
    for (const n of [0, -1, NaN]) expect(spanOf({ kind: "last", n, unit: "days" }, now)).toBeNull();
    expect(spanOf({ kind: "between", from: "", to: "" }, now)).toBeNull();
    expect(isSearching(asked({ when: { kind: "between", from: "", to: "" } }))).toBe(false);
    expect(spanOf({ kind: "last", n: 999_999_999, unit: "years" }, now)!.from).toBe(-Infinity);
  });

  it("between two days have both days in them, whichever is first", () => {
    const span = { from: at(2026, 1, 5), to: at(2026, 1, 8) };
    expect(spanOf({ kind: "between", from: "2026-01-05", to: "2026-01-07" })).toEqual(span);
    expect(spanOf({ kind: "between", from: "2026-01-07", to: "2026-01-05" })).toEqual(span);
    expect(spanOf({ kind: "between", from: "2026-01-05", to: "" })).toEqual({ from: span.from, to: Infinity });
    expect(spanOf({ kind: "between", from: "", to: "2026-01-07" })).toEqual({ from: -Infinity, to: span.to });
  });
});

describe("the documents that match", () => {
  const docs = [
    { id: "new.md", modified: at(2026, 5, 30), created: at(2026, 5, 30) },
    { id: "old.md", modified: at(2026, 5, 29), created: at(2024, 1, 1) },
    { id: "ancient.md", modified: at(2023, 1, 1), created: at(2023, 1, 1) },
  ];
  const ids = (s: Search, answer = null as Parameters<typeof matching>[2], opened = {}) => matching(docs, s, answer, opened, now).map((d) => d.id);

  it("are chosen by the date asked about", () => {
    const when = { kind: "last", n: 1, unit: "weeks" } as const;
    expect(ids(asked({ when }))).toEqual(["new.md", "old.md"]);
    expect(ids(asked({ when, dateOf: "created" }))).toEqual(["new.md"]);
    // One never opened isn't in any range.
    expect(ids(asked({ when, dateOf: "opened" }), null, { "ancient.md": at(2026, 5, 31) })).toEqual(["ancient.md"]);
  });

  it("have both the words and the date", () => {
    const answer = { found: new Map([["old.md", found("old.md")], ["ancient.md", found("ancient.md")]]), near: false, problem: "" };
    expect(ids(asked({ words: "x" }), answer)).toEqual(["old.md", "ancient.md"]);
    expect(ids(asked({ words: "x", when: { kind: "last", n: 1, unit: "weeks" } }), answer)).toEqual(["old.md"]);
  });
});

describe("looking inside the documents", () => {
  it("tries near spellings when nothing is as typed, and says so", async () => {
    const ask = vi.fn(async (q: SearchQuery) => (q.typos ? [found("a.md")] : []));
    const a = await look(asked({ words: "recieve" }), false, ask);
    expect([a.near, [...a.found.keys()]]).toEqual([true, ["a.md"]]);
    // Not when typos were allowed already, nor for a regular expression.
    for (const s of [asked({ words: "recieve", typos: true }), asked({ words: "x+", how: "pattern" })]) {
      ask.mockClear();
      expect((await look(s, false, ask)).near).toBe(false);
      expect(ask).toHaveBeenCalledOnce();
    }
  });

  it("asks once when something is as typed, without what the backend doesn't know", async () => {
    const ask = vi.fn(async () => [found("a.md")]);
    expect((await look(asked({ words: "plan" }), true, ask)).near).toBe(false);
    expect(ask).toHaveBeenCalledExactlyOnceWith({ words: "plan", how: "all", place: "everywhere", typos: false, matchCase: false, wholeWords: false, contains: [], onlyIn: [], notIn: [], outside: true });
  });

  it("gives the reason when it can't", async () => {
    const a = await look(asked({ words: "(", how: "pattern" }), false, () => Promise.reject("Not a pattern"));
    expect([a.problem, a.found.size]).toEqual(["Not a pattern", 0]);
  });

  it("isn't needed for dates alone", () => {
    const s = asked({ when: { kind: "today" } });
    expect([looksInside(s), isFiltered(s), isSearching(s)]).toEqual([false, true, true]);
    expect(looksInside(asked({ contains: ["tasks"] }))).toBe(true);
    expect(isSearching(asked({ words: "  " }))).toBe(false);
  });
});

it("is said in words", () => {
  expect(described(asked({ words: "plan" }))).toBe("");
  expect(described(asked({ when: { kind: "last", n: 7, unit: "days" }, contains: ["images", "tasks"] }))).toBe("edited in the last 7 days, with images and unfinished tasks");
  expect(described(asked({ dateOf: "opened", when: { kind: "last", n: 1, unit: "months" } }))).toBe("opened in the last month");
  expect(described(asked({ dateOf: "created", when: { kind: "between", from: "2026-01-05", to: "" } }))).toMatch(/^created since .*2026/);
});

describe("folders", () => {
  it("the nearest one chosen counts", () => {
    for (const c of cases) {
      for (const id of c.in) expect(inChosen(id, c), `${id} ${JSON.stringify(c)}`).toBe(true);
      for (const id of c.out) expect(inChosen(id, c), `${id} ${JSON.stringify(c)}`).toBe(false);
    }
  });

  it("say where to look, without starting a search", () => {
    const s = asked({ notIn: ["Confluence"] });
    expect(isSearching(s)).toBe(false);
    expect(described(s)).toBe("not in Confluence");
    const docs = ["a.md", "Confluence/b.md"].map((id) => ({ id, modified: now.getTime(), created: 0 }));
    expect(matching(docs, { ...s, when: { kind: "today" } }, null, {}, now).map((d) => d.id)).toEqual(["a.md"]);
  });
});
