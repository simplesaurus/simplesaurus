// @vitest-environment jsdom
// A recorded session (src/record.ts) says what was done, never what was
// written: a character typed is "a character", and a document's or a
// folder's name is left out.
import { describe as group, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
import { describe, keyName } from "../src/record";

const key = (key: string, mods: Partial<Record<"ctrlKey" | "altKey" | "metaKey" | "shiftKey", boolean>> = {}) => keyName({ key, ctrlKey: false, altKey: false, metaKey: false, shiftKey: false, ...mods });

group("what a recorded session keeps", () => {
  it("names shortcuts and named keys, and not the characters typed", () => {
    expect(key("a")).toBe("a character");
    expect(key("A", { shiftKey: true })).toBe("a character");
    expect(key("s", { ctrlKey: true })).toBe("Ctrl+S");
    expect(key("Enter")).toBe("Enter");
    expect(key("Tab", { shiftKey: true })).toBe("Shift+Tab");
  });

  it("names a control by what it says, and keeps documents' and folders' names and text out", () => {
    document.body.innerHTML = `
      <button class="tool-button" title="Export this document"><span id="in">Export</span></button>
      <article class="doc-card"><div class="doc-title" id="card">My private plan</div></article>
      <div class="ProseMirror"><p id="text">Secret words</p></div>
      <input id="field" aria-label="Server address" value="x">`;
    const at = (id: string) => describe(document.getElementById(id));
    expect(at("in")).toBe('span "Export this document"');
    expect(at("card")).toBe("div.doc-title");
    expect(at("text")).toBe("p in document");
    expect(at("field")).toBe("input");
    expect(describe(null)).toBe("window");
  });
});
