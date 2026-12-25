// @vitest-environment jsdom
// Folders outside the library, shown with its own (src/linked.ts).
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("../src/settings", () => ({ settings: { org: null, addons: [] }, openSettings: vi.fn(), docMoved: vi.fn() }));
import { chainOf, isLinked, linked, onLinked, parentOf, readLinked, setLinked, trail, type Linked } from "../src/linked";
import { childrenOf, dropPlace, folderTabs, inFolder, NEW, OTHER } from "../src/folder-tabs";
import { folderMayGo, rows, toReveal, workspaceFor, workspaceIn } from "../src/file-tree-model";
import { libraryTree, usedFolders } from "../src/home-tree";
import { folderMenu, documentMenu, type MenuPlace } from "../src/library-menus";
import { step } from "../src/layout/step";
import { initialLayout } from "../src/layout/layout";
import { needs } from "../src/layout/needs";
import { docId } from "../src/layout/kinds";

const doc = (id: string) => ({ id, title: id.split("/").pop()!, preview: "", head: "", modified: 1, created: 1, kept: false });
const NOTE = "/data/uni/2026/se364/notes/lecture.md";
const UNI: Linked = { roots: ["/data/uni"], missing: [], folders: ["/data/uni/2026", "/data/uni/2026/se364", "/data/uni/2026/se364/notes"], docs: [doc(NOTE)], cut: false };
const FOLDERS = ["Work", "Work/2026", ...UNI.roots, ...UNI.folders];
const NONE: Linked = { roots: [], missing: [], folders: [], docs: [], cut: false };

beforeEach(() => setLinked(UNI));
afterEach(() => (setLinked(NONE), vi.mocked(invoke).mockReset().mockResolvedValue(null), document.body.replaceChildren()));

it("takes a linked folder's paths apart from where it was linked, and the library's from its top", () => {
  expect(chainOf("Work/2026")).toEqual(["Work", "Work/2026"]);
  expect(chainOf("/data/uni")).toEqual(["/data/uni"]);
  expect(chainOf("/data/uni/2026/se364")).toEqual(["/data/uni", "/data/uni/2026", "/data/uni/2026/se364"]);
  expect(chainOf("")).toEqual([]);
  expect(chainOf("/gone/away")).toEqual(["/gone/away"]);
  expect([parentOf("/data/uni"), parentOf("/data/uni/2026"), parentOf("Work"), parentOf("Work/2026")]).toEqual(["", "/data/uni", "", "Work"]);
  expect(trail("/data/uni/2026/se364")).toBe("uni › 2026 › se364");
  // A folder whose name only begins the same isn't in it.
  expect([isLinked("/data/uni-old/a.md"), isLinked("data/uni/a.md"), isLinked(NOTE)]).toEqual([false, false, true]);
  setLinked({ ...NONE, roots: ["C:/Uni"] });
  expect(chainOf("C:/Uni/2026/a")).toEqual(["C:/Uni", "C:/Uni/2026", "C:/Uni/2026/a"]);
});

it("counts its documents among all files, and never as new or other files", () => {
  expect([inFolder(NOTE, ""), inFolder(NOTE, "/data/uni/2026"), inFolder(NOTE, NEW), inFolder(NOTE, OTHER), inFolder(NOTE, "Work")]).toEqual([true, true, false, false, false]);
  expect([inFolder("/tmp/x.md", OTHER), inFolder("/tmp/x.md", "")]).toEqual([true, false]);
  expect(childrenOf(FOLDERS, "")).toEqual(["Work", "/data/uni"]);
  expect(childrenOf(FOLDERS, "/data/uni")).toEqual(["/data/uni/2026"]);
});

it("shows it as a tab with the folders inside it in rows under it", () => {
  const box = folderTabs({ folders: FOLDERS, current: "/data/uni/2026", counts: () => 1, choose: vi.fn(), create: vi.fn(), drop: vi.fn(), peek: vi.fn(), menu: vi.fn(), add: vi.fn(), addCloud: vi.fn() });
  const names = [...box.querySelectorAll(".folder-row")].map((r) => [...r.querySelectorAll(".folder-tab-name")].map((n) => n.textContent));
  expect(names).toEqual([["All files", "New", "Work", "uni", "Other files"], ["All of uni", "2026"], ["All of 2026", "se364"]]);
  expect(box.querySelectorAll(".folder-tab-linked")).toHaveLength(1);
});

it("offers a local folder at the top's +, and makes a folder at once inside one", () => {
  const add = vi.fn();
  const tabs = (current: string) => folderTabs({ folders: FOLDERS, current, counts: () => 1, choose: vi.fn(), create: vi.fn(), drop: vi.fn(), peek: vi.fn(), menu: vi.fn(), add, addCloud: vi.fn() });
  const top = document.body.appendChild(tabs(""));
  const plus = top.querySelector<HTMLElement>('[aria-label="Add a folder"]')!;
  plus.click();
  expect(add).toHaveBeenCalledTimes(1);
  expect(top.querySelector("input")).toBeNull();
  add.mock.calls[0]![1]();
  expect(top.querySelector("input")).not.toBeNull();
  const inside = document.body.appendChild(tabs("/data/uni"));
  inside.querySelector<HTMLElement>('[aria-label="New folder in uni"]')!.click();
  expect(inside.querySelector("input")).not.toBeNull();
  expect(add).toHaveBeenCalledTimes(1);
});

it("keeps one whose drive isn't there as a tab that can be looked for again or removed", async () => {
  setLinked({ ...NONE, missing: ["/media/usb/uni"] });
  const menu = vi.fn();
  const box = folderTabs({ folders: ["Work"], current: "", counts: () => 0, choose: vi.fn(), create: vi.fn(), drop: vi.fn(), peek: vi.fn(), menu, add: vi.fn(), addCloud: vi.fn() });
  const tab = box.querySelector<HTMLElement>(".folder-tab.missing")!;
  expect(tab.textContent).toBe("uniNot available");
  tab.click();
  expect(menu).toHaveBeenCalledWith("/media/usb/uni", tab);
  const items = folderMenu("/media/usb/uni", tab, {} as MenuPlace, { rename: vi.fn(), remove: vi.fn() }).flatMap((i) => (i === "sep" ? [] : [i]));
  expect(items.map((i) => i.label)).toEqual(["Look again", "Remove from Simplesaurus"]);
  items[1]!.run();
  await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("forget_synced_folder", { folder: "/media/usb/uni" }));
});

it("lets nothing be dragged into, out of or about in it", () => {
  expect(dropPlace({ kind: "doc", id: "a.md" }, { folder: "/data/uni", all: false })).toBeNull();
  expect(dropPlace({ kind: "doc", id: NOTE }, { folder: "Work", all: false })).toBeNull();
  expect(dropPlace({ kind: "folder", path: "Work" }, { folder: "/data/uni", all: false })).toBeNull();
  expect(folderMayGo("/data/uni/2026", "Work") || folderMayGo("Work", "/data/uni")).toBe(false);
  expect(dropPlace({ kind: "doc", id: "a.md" }, { folder: "Work", all: false })).toBe("Work");
});

it("is in the files tree after the library's folders, open down to the document on screen", () => {
  const open = new Set(toReveal(NOTE, ""));
  expect(open).toEqual(new Set(["", ...UNI.roots, ...UNI.folders]));
  const seen = rows({ folders: FOLDERS, docs: [doc("Work/a.md"), doc(NOTE)], workspace: "", open });
  expect(seen.map((r) => [r.level, r.kind === "doc" ? r.title : r.name])).toEqual([[1, "Library"], [2, "Work"], [2, "uni"], [3, "2026"], [4, "se364"], [5, "notes"], [6, "lecture.md"]]);
  expect(workspaceFor(NOTE, "", "opened")).toBe("/data/uni/2026/se364/notes");
  // Its drive has gone: the tree goes back to the library.
  setLinked(NONE);
  expect(workspaceIn("/data/uni/2026", ["Work"])).toBe("");
});

it("is a folder of the desk, with its documents counted", () => {
  const tree = libraryTree(FOLDERS, [doc("Work/a.md"), doc(NOTE)]);
  expect(tree.get("")!.folders).toEqual(["Work", "/data/uni"]);
  expect([tree.get("")!.count, tree.get("/data/uni")!.count]).toEqual([2, 1]);
  expect(tree.has("/data")).toBe(false);
  expect(usedFolders([doc("/data/uni/top.md"), doc(NOTE)], { "/data/uni/top.md": 5, [NOTE]: 5 }, 10, 5)).toEqual(["/data/uni/2026/se364/notes"]);
});

it("offers only what can be done to files that aren't the library's", () => {
  const place = { library: () => ({ folders: [], kept: [], places: [] }), submenu: { kind: "fileTree" }, changed: vi.fn(), open: vi.fn(), newDocument: vi.fn(), newFolder: vi.fn() } as unknown as MenuPlace;
  const own = { rename: vi.fn(), remove: vi.fn(), trash: vi.fn() };
  const labels = (items: ReturnType<typeof folderMenu>) => items.flatMap((i) => (i === "sep" ? [] : [i.label]));
  expect(labels(documentMenu(doc(NOTE), document.body, place, own))).toEqual(["Open", "New document here", "Copy path", "Show in file manager"]);
  expect(labels(folderMenu("/data/uni/2026", document.body, place, own))).toEqual(["New document", "New folder", "Copy path", "Show in file manager"]);
  expect(labels(folderMenu("/data/uni", document.body, place, own))).toContain("Remove from Simplesaurus");
  expect(labels(folderMenu("Work", document.body, place, own))).toContain("Delete folder…");
});

it("has the files tree beside its documents, and not history or attachments", () => {
  let l = step(initialLayout({ kind: "all" }), { kind: "openDocument", doc: docId(NOTE), place: "linked" });
  l = step(l, { kind: "openPanel", panel: { kind: "files" } });
  expect(l.screen).toMatchObject({ place: "linked", files: { kind: "files" } });
  expect(needs(l).map((k) => k.kind)).toContain("folderList");
  for (const kind of ["history", "attachments"] as const) expect(step(l, { kind: "openPanel", panel: { kind } })).toBe(l);
  expect(step(l, { kind: "trashDocument", tab: { kind: "all" } })).toBe(l);
  expect(step(l, { kind: "closePanel", side: "files" }).screen).toMatchObject({ files: null });
});

it("says when what is in it changed, once, and keeps what it had when it can't be read", async () => {
  const told = vi.fn();
  const stop = onLinked(told);
  vi.mocked(invoke).mockResolvedValue({ ...UNI, docs: [doc(NOTE), doc("/data/uni/new.md")] });
  await readLinked();
  await readLinked();
  expect(told).toHaveBeenCalledTimes(1);
  vi.mocked(invoke).mockRejectedValue("busy");
  await readLinked();
  expect(linked().docs).toHaveLength(2);
  stop();
});

it("reads once more when asked while reading", async () => {
  let answer = (_: Linked) => {};
  vi.mocked(invoke).mockImplementationOnce(() => new Promise((r) => (answer = r as typeof answer)));
  vi.mocked(invoke).mockResolvedValue({ ...UNI, docs: [] });
  const first = readLinked();
  void readLinked();
  answer(UNI);
  await first;
  expect(invoke).toHaveBeenCalledTimes(2);
  expect(linked().docs).toEqual([]);
});
