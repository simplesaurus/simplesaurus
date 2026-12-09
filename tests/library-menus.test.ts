// A document's and a folder's menu are the same list wherever they are
// opened (the files tree, the home page): library-menus.ts.
import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (cmd: string) => (cmd === "runnable_agents" ? ["claude"] : null)) }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

const { documentMenu, folderMenu } = await import("../src/library-menus");
const { settings } = await import("../src/settings");
const { runnableAgents } = await import("../src/ai-actions");
import type { MenuItem } from "../src/ui";
import type { MenuPlace } from "../src/library-menus";

const place = (keys = false): MenuPlace => ({
  library: () => ({ folders: ["Work", "Work/2026", "Home"], kept: [], places: [] }),
  submenu: { kind: "fileTree" },
  changed: () => {},
  open: () => {},
  newDocument: () => {},
  newFolder: () => {},
  keys,
});
const labels = (items: MenuItem[]) => items.map((i) => (i === "sep" ? "—" : i.label));
const item = (items: MenuItem[], label: string) => items.find((i): i is Exclude<MenuItem, "sep"> => i !== "sep" && i.label === label)!;
const doc = { id: "Work/plan.md", title: "Plan", kept: false };
const own = { rename: () => {}, trash: () => {}, remove: () => {} };

describe("the library's menus", () => {
  it("give a document the same choices in the tree and on the home page", async () => {
    await runnableAgents();
    const tree = documentMenu(doc, { x: 0, y: 0 }, place(true), own);
    const home = documentMenu(doc, { x: 0, y: 0 }, place(false), own);
    expect(labels(tree)).toEqual(labels(home));
    expect(labels(tree)).toEqual(["Open", "Rename", "Duplicate", "Move to…", "New document here", "—", "Start agent here", "Copy path", "Show in file manager", "—", "Disable Cloud Sync", "Save as template", "—", "Move to trash"]);
    // Only the tree has the keys.
    expect(item(tree, "Rename").hint).toBe("F2");
    expect(item(home, "Rename").hint).toBeUndefined();
    expect(item(tree, "Start agent here")).toMatchObject({ hint: "Claude, in a terminal", disabled: false });
  });

  it("give a folder its choices, and the top of the tree none that move or remove it", () => {
    expect(labels(folderMenu("Work", { x: 0, y: 0 }, place(), own))).toEqual(["New document", "New folder", "—", "Rename", "Move to…", "—", "Start agent here", "Copy path", "Show in file manager", "—", "Disable Cloud Sync", "Sync location…", "—", "Delete folder…"]);
    expect(labels(folderMenu("Work", { x: 0, y: 0 }, place(), { ...own, top: true }))).not.toContain("Rename");
    expect(labels(folderMenu("", { x: 0, y: 0 }, place(), own))).toEqual(["New document", "New folder", "—", "Start agent here", "Copy path", "Show in file manager"]);
  });

  it("keeps Start agent here from starting one with AI turned off", () => {
    settings.aiOff = true;
    expect(item(folderMenu("Work", { x: 0, y: 0 }, place(), own), "Start agent here").disabled).toBe("AI is turned off in Settings");
    settings.aiOff = false;
  });
});
