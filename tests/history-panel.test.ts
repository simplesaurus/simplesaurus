// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { onDocument } from "./on-screen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { invoke } from "@tauri-apps/api/core";
import { diffLines, openHistoryPanel } from "../src/history-panel";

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

describe("a version that can't be read", () => {
  it("says so, and offers no Restore", async () => {
    document.body.innerHTML = `<div class="editor-page"><div class="editor-body"></div></div>`;
    const versions = [
      { id: "v2", time: Date.now(), summary: "Edited", author: "A", path: "notes.md", agent: false },
      { id: "v1", time: Date.now() - 60_000, summary: "Created", author: "A", path: "notes.md", agent: false },
    ];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "history_versions") return versions;
      if (cmd === "history_read") throw "That version doesn't have this document.";
      return null;
    });
    const restore = vi.fn();
    onDocument();
    await openHistoryPanel("notes.md", () => "# Notes\n\nNow.\n", restore, async () => {});
    await vi.waitFor(() => expect(document.querySelector(".history-view")?.textContent).toContain("That version doesn't have this document."));
    expect(document.querySelector(".history-restore")).toBeNull();
    expect(restore).not.toHaveBeenCalled();
  });
});
