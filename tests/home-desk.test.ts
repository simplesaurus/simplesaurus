// @vitest-environment jsdom
// The home page as a desk and columns (src/home-desk.ts), drawn by home.ts.
import { beforeEach, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []), convertFileSrc: (p: string) => p }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn() }));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ onResized: async () => () => {}, isMaximized: async () => false, onFocusChanged: async () => () => {} }) }));
import { invoke } from "@tauri-apps/api/core";
import { renderHome, setNav } from "../src/home";
import { currentFolder } from "../src/folder-tabs";
import { setLinked } from "../src/linked";
import { closeMenu } from "../src/ui";
import { settings, update } from "../src/settings";
import { onHome } from "./on-screen";

const doc = (id: string, modified: number) => ({ id, title: id.split("/").pop()!.replace(".md", ""), preview: "", head: `# ${id}`, modified, created: modified, kept: false });
let docs = [doc("Clients/Acme/Reports/Findings.md", 5e11), doc("Clients/Acme/Plan.md", 4e11), doc("Work/Budget.md", 3e11), doc("Loose.md", 2e11)];
let folders = ["Clients", "Clients/Acme", "Clients/Acme/Reports", "Work"];
const page = document.createElement("div");
const open = vi.fn(async () => {});
const home = () => renderHome(page);

const q = (s: string) => [...page.querySelectorAll<HTMLElement>(s)];
const columns = () => q(".desk-column").map((c) => c.getAttribute("aria-label") ?? (c as HTMLElement & { ariaLabel: string }).ariaLabel);
const row = (name: string) => q(".desk-row").find((r) => r.querySelector(".desk-name")!.textContent === name)!;
const chosen = () => q('.desk-row[aria-selected="true"] .desk-name').map((n) => n.textContent);
const visible = (s: string) => q(s).some((e) => !e.closest("[hidden]"));

beforeEach(async () => {
  vi.mocked(invoke).mockImplementation(async (cmd, args) => (cmd === "list_docs" ? ((args as { templates: boolean }).templates ? [] : docs) : cmd === "list_folders" ? folders : cmd === "ai_supported" ? false : []));
  document.body.replaceChildren(page);
  setNav({ open, home, guide: async () => {} });
  open.mockClear();
  onHome();
  await update({ homePage: "desk", deskSmall: [], opened: { "Work/Budget.md": 9 } });
  await home();
});

it("starts at the desk: the document opened last first, and the rest in a list", () => {
  expect(q(".desk-cards .doc-title").map((t) => t.textContent)[0]).toBe("Budget");
  expect(columns()).toEqual(["All folders"]);
  expect(q(".desk-side .desk-column .desk-row .desk-name").map((n) => n.textContent)).toEqual(["Clients", "Work", "Not in a folder"]);
  expect(visible(".doc-grid")).toBe(false);
});

it("opens a column for each folder down to a document, from the folder on its card", () => {
  q("button.doc-folder").find((b) => b.title === "Show in Clients › Acme › Reports")!.click();
  expect(currentFolder()).toBe("Clients/Acme/Reports");
  expect(columns()).toEqual(["All folders", "Clients", "Acme", "Reports"]);
  expect(chosen()).toEqual(["Clients", "Acme", "Reports", "Findings"]);
  expect(q(".desk-previewed span")[0]!.textContent).toBe("Findings");
  expect(open).not.toHaveBeenCalled();
});

it("opens a document at one press, and marks it for coming back", () => {
  row("Work").click();
  row("Budget").click();
  expect(open).toHaveBeenCalledWith("Work/Budget.md");
  expect(chosen()).toEqual(["Work", "Budget"]);
});

it("lists documents in the folder looked at, and only folders on the way to it", () => {
  row("Clients").click();
  row("Acme").click();
  expect(row("Plan")).toBeTruthy();
  row("Reports").click();
  expect(row("Plan")).toBeUndefined();
  expect(row("Findings")).toBeTruthy();
});

it("filters by name through every folder inside the one looked at", () => {
  row("Clients").click();
  const filter = q(".desk-filter")[0] as HTMLInputElement;
  filter.value = "find";
  filter.dispatchEvent(new Event("input", { bubbles: true }));
  expect(q(".last .desk-row .desk-name").map((n) => n.textContent)).toEqual(["Findings"]);
  expect(q(".last .desk-within")[0]!.textContent).toBe("Acme › Reports");
  // Another folder: all of it.
  row("Work").click();
  expect(filter.value).toBe("");
});

it("minimises a column to its name and opens it again, and remembers it", async () => {
  row("Clients").click();
  row("Acme").click();
  const column = () => q(".desk-columns .desk-column")[0]!;
  column().querySelector<HTMLElement>('[aria-label="Minimise Clients"]')!.click();
  expect(column().classList.contains("is-small")).toBe(true);
  expect(document.activeElement?.textContent).toBe("Clients");
  expect(settings.deskSmall).toEqual(["Clients"]);
  // Looked at itself, it is shown whole; on the way to another, small again.
  row("Clients").click();
  expect(column().classList.contains("is-small")).toBe(false);
  row("Acme").click();
  expect(column().classList.contains("is-small")).toBe(true);
  column().querySelector<HTMLElement>(".desk-strip")!.click();
  expect(column().classList.contains("is-small")).toBe(false);
  expect(settings.deskSmall).toEqual([]);
});

it("goes back to the desk with Escape", () => {
  row("Work").click();
  q(".desk-columns .pick-list")[0]!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
  expect(currentFolder()).toBe("");
  expect(visible(".desk-page")).toBe(true);
});

it("keeps the columns, when the library changes", async () => {
  row("Work").click();
  const before = q(".desk-column")[1];
  docs = [...docs, doc("Work/New one.md", 6e11)];
  await home();
  expect(q(".desk-column")[1]).toBe(before);
  expect(row("New one")).toBeTruthy();
  // Its folder gone, the desk is what is left.
  docs = docs.filter((d) => !d.id.startsWith("Work/"));
  folders = folders.filter((f) => f !== "Work");
  await home();
  expect(currentFolder()).toBe("");
  expect(columns()).toEqual(["All folders"]);
});

it("has the same cards after a search has shown them in its results", async () => {
  const before = q(".desk-cards .doc-card").length;
  const box = page.querySelector<HTMLInputElement>(".search input")!;
  const type = (words: string) => ((box.value = words), box.dispatchEvent(new Event("input", { bubbles: true })));
  type("Loose");
  await vi.waitFor(() => expect(visible(".desk")).toBe(false));
  type("");
  await vi.waitFor(() => expect(visible(".desk")).toBe(true));
  expect(q(".desk-cards .doc-card")).toHaveLength(before);
});

it("offers what the band of templates does, from New", () => {
  q(".desk-new")[0]!.click();
  const items = [...document.querySelectorAll(".menu button, .menu [role=menuitem]")].map((b) => b.textContent);
  expect(items.join("\n")).toMatch(/Blank document[^]*All templates[^]*New folder[^]*Import files/);
  closeMenu();
});

it("is drawn as cards again as soon as the setting says so", async () => {
  await update({ homePage: "cards" });
  await vi.waitFor(() => expect(visible(".doc-grid .doc-card")).toBe(true));
  expect(q(".desk")).toHaveLength(0);
  expect(q(".start-band")).toHaveLength(1);
});

it("has the search's settings beside the desk, until they are closed", () => {
  const panel = q(".home-body > .search-panel")[0]!;
  page.querySelector<HTMLElement>(".search input")!.dispatchEvent(new Event("pointerdown", { bubbles: true }));
  expect(panel.hidden).toBe(false);
  expect(panel.parentElement).toBe(q(".desk")[0]!.parentElement);
  panel.querySelector<HTMLElement>('[aria-label="Close search settings"]')!.click();
  expect(panel.hidden).toBe(true);
});

it("a local folder's document has the name of its folder on its card, and its own menu", async () => {
  const none = { roots: [], missing: [], folders: [], docs: [], cut: false };
  setLinked({ ...none, roots: ["/data/uni"], folders: ["/data/uni/notes"], docs: [doc("/data/uni/notes/Lecture.md", 9e11)] });
  await update({ opened: { "/data/uni/notes/Lecture.md": 99 } });
  await home();
  const card = q(".desk-cards .doc-card").find((c) => c.textContent!.includes("Lecture"))!;
  expect(card.querySelector(".doc-folder")!.textContent).toBe("notes");
  expect(card.textContent).not.toContain("/data");
  card.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }));
  const items = [...document.querySelectorAll(".menu-item")].map((m) => m.textContent);
  expect(items).toContain("New document here");
  expect(items.join()).not.toContain("trash");
  closeMenu();
  setLinked(none);
});
