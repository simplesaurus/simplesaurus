// @vitest-environment jsdom
// Where something dragged onto a folder tab goes (src/folder-tabs.ts dropPlace).
import { describe, expect, it } from "vitest";
import { NEW, OTHER, dropPlace, parentOf } from "../src/folder-tabs";

const tab = (folder: string, all = false) => ({ folder, all });

describe("a document dropped on a tab", () => {
  const doc = { kind: "doc", id: "2026/plan.md" } as const;
  it("goes into the tab's folder; New is out of every folder; All files and Other files aren't places", () => {
    expect(dropPlace(doc, tab("Work"))).toBe("Work");
    expect(dropPlace(doc, tab("2026", true))).toBe("2026");
    expect(dropPlace(doc, tab(NEW))).toBe("");
    expect(dropPlace(doc, tab("", true))).toBeNull();
    expect(dropPlace(doc, tab(OTHER))).toBeNull();
  });
});

describe("a folder's tab dropped on a tab", () => {
  const folder = { kind: "folder", path: "2026/drafts" } as const;
  it("goes into that folder, and onto All files out to the library itself", () => {
    expect(dropPlace(folder, tab("Work"))).toBe("Work");
    expect(dropPlace(folder, tab("Work/old", true))).toBe("Work/old");
    expect(dropPlace(folder, tab("", true))).toBe("");
  });
  it("never into itself, a folder inside it, where it already is, or a tab that lists documents", () => {
    expect(dropPlace(folder, tab("2026/drafts"))).toBeNull();
    expect(dropPlace(folder, tab("2026/drafts/old"))).toBeNull();
    expect(dropPlace(folder, tab("2026"))).toBeNull();
    expect(dropPlace(folder, tab("2026", true))).toBeNull();
    expect(dropPlace({ kind: "folder", path: "Work" }, tab("", true))).toBeNull();
    expect(dropPlace(folder, tab(NEW))).toBeNull();
    expect(dropPlace(folder, tab(OTHER))).toBeNull();
    // (A folder whose name another's begins with is not inside it.)
    expect(dropPlace({ kind: "folder", path: "Work" }, tab("Workshop"))).toBe("Workshop");
  });
  it("knows the folder a folder is in", () => {
    expect(parentOf("2026/drafts/old")).toBe("2026/drafts");
    expect(parentOf("Work")).toBe("");
  });
});
