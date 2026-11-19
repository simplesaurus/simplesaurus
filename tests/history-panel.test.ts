import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { diffLines } from "../src/history-panel";

describe("comparing versions", () => {
  it("marks what was added and what is gone, keeping what stayed", () => {
    const d = diffLines(["# Notes", "", "One.", "Two."], ["# Notes", "", "One, changed.", "Two.", "Three."]);
    expect(d.map((l) => `${l.kind[0]} ${l.text}`)).toEqual(["s # Notes", "s ", "r One.", "a One, changed.", "s Two.", "a Three."]);
  });
  it("handles empty sides", () => {
    expect(diffLines([], ["a"])).toEqual([{ kind: "added", text: "a" }]);
    expect(diffLines(["a"], [])).toEqual([{ kind: "removed", text: "a" }]);
  });
});
