// @vitest-environment jsdom
// The open document's name in its bar opens the menu its row in the files
// tree has, and is edited where it is.
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn(async (cmd: string): Promise<unknown> => (cmd === "list_folders" ? ["Home", "Work"] : cmd === "kept_folders" || cmd === "runnable_agents" ? [] : cmd === "doc_kept" ? false : null));
vi.mock("@tauri-apps/api/core", () => ({ invoke }));
vi.mock("@tauri-apps/plugin-opener", () => ({ revealItemInDir: vi.fn() }));

const { documentName } = await import("../src/document-name");
const { documentMenu } = await import("../src/library-menus");
const { putLayout, send } = await import("../src/layout-driver");
const { initialLayout } = await import("../src/layout/layout");
const { docId } = await import("../src/layout/kinds");

let openDoc: string | null = null;
const host = {
  open: vi.fn(),
  openId: () => openDoc,
  newDocument: vi.fn(),
  renameOpen: vi.fn(),
  trashOpen: vi.fn(),
  moveOpen: vi.fn(async (folder: string) => `${folder}/plan.md`),
  saveOpen: vi.fn(async () => {}),
};
let outsideAt = "";
const show = (id: string, outside = false) => {
  outsideAt = id;
  openDoc = outside ? null : id;
  send({ kind: "openDocument", doc: docId(id), place: outside ? "outside" : "library" });
  const name = documentName({ title: "Plan", host, outside: outside ? () => outsideAt : null, renameBlocked: false, changed: () => {} });
  document.body.replaceChildren(name);
  return name;
};
const labels = () => [...document.querySelectorAll(".menu-item > span")].map((s) => s.textContent);
const press = (label: string) => [...document.querySelectorAll<HTMLButtonElement>(".menu-item")].find((b) => b.firstElementChild!.textContent!.trim() === label)!.click();
const opened = () => vi.waitFor(() => expect(document.querySelector(".menu")).not.toBeNull());

beforeEach(() => {
  vi.clearAllMocks();
  putLayout(initialLayout({ kind: "all" }));
});

describe("the open document's name", () => {
  it("opens the menu its row in the files tree has, by a click or a right-click", async () => {
    const name = show("Work/plan.md");
    const none = { x: 0, y: 0 };
    const tree = documentMenu({ id: "Work/plan.md", title: "Plan", kept: false }, none, { library: () => ({ folders: [], kept: [], places: [] }), submenu: { kind: "fileTree" }, changed() {}, open() {}, newDocument() {}, newFolder() {}, keys: true }, { rename() {}, trash() {} });
    const wanted = tree.flatMap((i) => (i === "sep" ? [] : [i.label]));
    name.click();
    await opened();
    expect(labels()).toEqual(wanted);
    send({ kind: "closeMenu" });
    document.body.replaceChildren(name);
    name.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
    await opened();
    expect(labels()).toEqual(wanted);
  });

  it("moves the open document by its own way, and copies it once it is saved", async () => {
    const name = show("Work/plan.md");
    name.click();
    await opened();
    press("Move to…");
    press("Home");
    expect(host.moveOpen).toHaveBeenCalledWith("Home");
    expect(invoke).not.toHaveBeenCalledWith("move_doc", expect.anything());
    name.click();
    await opened();
    press("Duplicate");
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("duplicate_doc", { id: "Work/plan.md" }));
    expect(host.saveOpen).toHaveBeenCalledOnce();
  });

  it("is renamed where it is: Enter keeps the new name, Escape the old", async () => {
    const name = show("Work/plan.md");
    const type = async (to: string, key: string) => {
      name.click();
      await opened();
      press("Rename");
      const input = document.querySelector<HTMLInputElement>(".doc-name-input")!;
      expect(input.value).toBe("Plan");
      expect(name.hidden).toBe(true);
      input.value = to;
      input.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true }));
      expect(document.querySelector(".doc-name-input")).toBeNull();
      expect(name.hidden).toBe(false);
    };
    await type("Other", "Escape");
    expect(host.renameOpen).not.toHaveBeenCalled();
    await type("Other", "Enter");
    expect(host.renameOpen).toHaveBeenCalledExactlyOnceWith("Other");
  });

  it("doesn't give a name typed for one document to the next", async () => {
    const name = show("Work/plan.md");
    name.click();
    await opened();
    press("Rename");
    const input = document.querySelector<HTMLInputElement>(".doc-name-input")!;
    input.value = "Other";
    openDoc = "Home/next.md";
    input.dispatchEvent(new FocusEvent("blur"));
    expect(host.renameOpen).not.toHaveBeenCalled();
  });

  it("of a file outside the library has only what can be done to one", async () => {
    show("/home/ann/plan.md", true).click();
    await opened();
    expect(labels()).toEqual(["Copy path", "Show in file manager"]);
  });
});
