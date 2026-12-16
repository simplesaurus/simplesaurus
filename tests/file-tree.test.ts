import { describe, expect, it } from "vitest";
import { dropFolder, folderMayGo, movedOpen, rowKey, rows, toReveal, workspaceFor, workspaceIn, type Row } from "../src/file-tree-model";

const folders = ["Work", "Work/2026", "Work/2026/jan", "Acme", "Home"];
const docs = [
  { id: "notes.md", title: "Notes" },
  { id: "Work/plan.md", title: "Plan" },
  { id: "Work/2026/goals.md", title: "Goals" },
  { id: "Work/2026/jan/a.md", title: "A" },
  { id: "Acme/shared.md", title: "Shared" },
];
const names = (rs: Row[]) => rs.map((r) => `${"  ".repeat(r.level - 1)}${r.kind === "doc" ? r.title : r.name}`);

describe("the files tree", () => {
  it("shows the workspace, its folders and then its documents, opening only the open folders", () => {
    expect(names(rows({ folders, docs, workspace: "", open: new Set([""]) }))).toEqual(["Library", "  Acme", "  Home", "  Work", "  Notes"]);
    expect(names(rows({ folders, docs, workspace: "", open: new Set(["", "Work"]) }))).toEqual(["Library", "  Acme", "  Home", "  Work", "    2026", "    Plan", "  Notes"]);
    // Closed, the workspace shows only itself.
    expect(names(rows({ folders, docs, workspace: "", open: new Set() }))).toEqual(["Library"]);
  });

  it("roots the tree at a folder set as the workspace, showing only what is in it", () => {
    const rs = rows({ folders, docs, workspace: "Work/2026", open: new Set(["Work/2026", "Work/2026/jan"]) });
    expect(names(rs)).toEqual(["2026", "  jan", "    A", "  Goals"]);
    expect(rs[0]).toMatchObject({ kind: "root", path: "Work/2026" });
  });

  it("marks the organisation's folder, which sits in the library's root", () => {
    const rs = rows({ folders, docs, workspace: "", open: new Set([""]), shared: "Acme" });
    expect(rs.find((r) => r.kind === "folder" && r.path === "Acme")).toMatchObject({ shared: true });
    expect(rs.find((r) => r.kind === "folder" && r.path === "Home")).toMatchObject({ shared: false, empty: true });
  });

  it("falls back to the nearest folder still there when the workspace went", () => {
    expect(workspaceIn("Work/2026/feb", folders)).toBe("Work/2026");
    expect(workspaceIn("Gone/deep", folders)).toBe("");
    expect(workspaceIn("Work", folders)).toBe("Work");
  });

  it("starts at the folder of a document opened from outside the tree", () => {
    expect(workspaceFor("Work/2026/goals.md", "", "opened")).toBe("Work/2026");
    expect(workspaceFor("Work/plan.md", "Work/2026", "opened")).toBe("Work");
    expect(workspaceFor("notes.md", "Work", "opened")).toBe("");
  });

  it("stays where it is while documents are opened from it, unless one isn't in it", () => {
    expect(workspaceFor("Work/2026/goals.md", "", "browsed")).toBe("");
    expect(workspaceFor("Work/2026/goals.md", "Work", "browsed")).toBe("Work");
    expect(workspaceFor("Home/a.md", "Work", "browsed")).toBe("Home");
    expect(workspaceFor("Workshop/a.md", "Work", "browsed")).toBe("Workshop");
  });

  it("opens the folders down to a document, if it is in the workspace", () => {
    expect(toReveal("Work/2026/jan/a.md", "Work")).toEqual(["Work", "Work/2026/jan", "Work/2026"]);
    expect(toReveal("notes.md", "")).toEqual([""]);
    expect(toReveal("notes.md", "Work")).toEqual([]);
    expect(toReveal("Workshop/x.md", "Work")).toEqual([]);
  });

  it("keeps folders open when the folder holding them is renamed or moved", () => {
    expect([...movedOpen(new Set(["", "Work", "Work/2026", "Workshop"]), "Work", "Office")]).toEqual(["", "Office", "Office/2026", "Workshop"]);
  });

  it("drops into the folder under the pointer, or the folder a document under it is in", () => {
    const rs = rows({ folders, docs, workspace: "", open: new Set(["", "Work"]) });
    const plan = rs.find((r) => rowKey(r) === "d:Work/plan.md")!;
    expect(dropFolder(plan)).toBe("Work");
    expect(dropFolder(rs[0])).toBe("");
    expect(folderMayGo("Work", "Work/2026")).toBe(false);
    expect(folderMayGo("Work/2026", "Work")).toBe(false);
    expect(folderMayGo("Work/2026", "Home")).toBe(true);
    expect(folderMayGo("Work/2026", "")).toBe(true);
  });
});
