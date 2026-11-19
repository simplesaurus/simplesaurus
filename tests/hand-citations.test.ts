vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { findInText, fits } from "../src/hand-citations";
import type { SourceInfo } from "../src/citestyle";

const infos = new Map<string, SourceInfo>([
  ["smith", { names: ["Smith"], etAl: false, year: "2024" }],
  ["lovelace", { names: ["Ada Lovelace"], etAl: false, year: "1843" }],
  ["who", { names: ["World Health Organization"], etAl: false, year: "2023" }],
  ["garcia", { names: ["García", "Lee"], etAl: false, year: "2020" }],
  ["geo", { names: [], etAl: false, year: "2026", title: "Geophagia" }],
  ["m-a", { names: ["Müller"], etAl: true, year: "2019a" }],
  ["m-b", { names: ["Müller"], etAl: true, year: "2019b" }],
]);
const order = new Map([["smith", 1], ["lovelace", 2]]);
const find = (t: string) => findInText(t, infos, order, true).map((f) => [t.slice(f.start, f.end), f.labels.join("|"), f.narrative]);

describe("hand-written citations", () => {
  it("finds parenthetical citations that match a source", () => {
    expect(find("Caching is fast (Smith, 2024).")).toEqual([["(Smith, 2024)", "smith", false]]);
    expect(find("As noted (Lovelace 1843, p. 12), engines compute.")).toEqual([["(Lovelace 1843, p. 12)", "lovelace", false]]);
    expect(find("Rates rose (World Health Organization, 2023).")).toEqual([["(World Health Organization, 2023)", "who", false]]);
    expect(find("See (Garcia & Lee, 2020) for more.")).toEqual([["(Garcia & Lee, 2020)", "garcia", false]]);
    expect(find("Eating soil is common (Geophagia, 2026).")).toEqual([["(Geophagia, 2026)", "geo", false]]);
  });

  it("finds narrative citations", () => {
    expect(find("Smith (2024) showed it.")).toEqual([["Smith (2024)", "smith", true]]);
    expect(find("García and Lee (2020) disagree.")).toEqual([["García and Lee (2020)", "garcia", true]]);
  });

  it("offers each source when the year alone can't tell them apart", () => {
    expect(find("Müller et al. (2019) found it.")).toEqual([["Müller et al. (2019)", "m-a|m-b", true]]);
    expect(find("Müller et al. (2019b) found it.")).toEqual([["Müller et al. (2019b)", "m-b", true]]);
  });

  it("ignores text that doesn't match a source", () => {
    expect(find("Smith (2023) is a different paper. Jones (2024) too. (See below, 2024).")).toEqual([]);
    expect(find("The range (2019 to 2024) and (n=2024).")).toEqual([]);
  });

  it("matches numbers in numbered styles", () => {
    const f = findInText("As shown in [2] and [9].", infos, order, false);
    expect(f.map((x) => x.labels)).toEqual([["lovelace"]]);
  });

  it("matches surnames whatever the accents", () => {
    expect(fits({ names: ["Müller"], etAl: false, year: "2019" }, "Muller", "2019")).toBe(true);
  });
});
