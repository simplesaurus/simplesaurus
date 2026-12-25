// @vitest-environment jsdom
import { expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { folderTabs, NEW, OTHER } from "../src/folder-tabs";
import { cloudLocationsMenu } from "../src/cloud-locations-menu";
import { openSettings } from "../src/settings";
import { openLocationDialog } from "../src/sync-locations";
import { onHome } from "./on-screen";
vi.mock("../src/settings", () => ({ settings: { org: null }, openSettings: vi.fn() }));
vi.mock("../src/sync-locations", () => ({ openLocationDialog: vi.fn() }));

it("puts cloud setup beside the root plus and opens the chosen connection flow", async () => {
  vi.mocked(invoke).mockResolvedValue({ vaults: [], providers: [{ name: "Dropbox", path: "/Dropbox" }], folders: [{ path: "/missing", available: false, vault: true }, { path: "/data/uni", available: true, vault: false }] });
  onHome();
  const change = { pressed: vi.fn(), settled: vi.fn() };
  const tabs = (current: string) => folderTabs({ folders: ["Work", "Work/2026"], current, counts: () => 0, choose: vi.fn(), create: vi.fn(), drop: vi.fn(), peek: vi.fn(), menu: vi.fn(), add: vi.fn(), addCloud: (b) => cloudLocationsMenu(b, change, vi.fn()) });
  document.body.append(tabs(""));
  const cloud = document.querySelector<HTMLButtonElement>('[aria-label="Add a folder"] + [aria-label="Add cloud location"]')!;
  const choose = async (text: string) => {
    cloud.click();
    await vi.waitFor(() => expect(document.querySelector('[role="menuitem"]')).not.toBeNull());
    expect(document.querySelector('[role="menu"]')?.textContent).toContain("Dropbox folder…");
    expect(document.querySelector('[role="menu"]')?.textContent).not.toContain("OneDrive folder…");
    expect(document.querySelector('[role="menuitem"]:disabled')?.textContent).toContain("Not available");
    // A local folder is on the home page, and added with the +: not here.
    expect(document.querySelector('[role="menu"]')?.textContent).not.toMatch(/\/data\/uni|local folder/i);
    [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.firstElementChild?.textContent === text)!.click();
  };
  await choose("Connect an organisation…");
  expect(openSettings).toHaveBeenCalledWith("organisation");
  await choose("Git repository…");
  expect(openLocationDialog).toHaveBeenCalledWith("", "", change);
  await choose("Remove a vault…");
  const missing = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.firstElementChild?.textContent === "/missing")!;
  expect(missing.disabled).toBe(false);
  missing.click();
  expect(invoke).toHaveBeenCalledWith("forget_synced_folder", { folder: "/missing" });
  // It is the library's: once, at the end of the first row, whichever tab is open.
  for (const current of ["", "Work", "Work/2026", NEW, OTHER]) {
    const box = tabs(current);
    expect(box.querySelectorAll('[aria-label="Add cloud location"]'), current).toHaveLength(1);
    expect(box.firstElementChild!.lastElementChild!.getAttribute("aria-label"), current).toBe("Add cloud location");
  }
});

it("offers what the add-ons turned on have, though they weren't read yet", async () => {
  onHome();
  const manifest = JSON.stringify({ id: "wiki", name: "Wiki", version: "1", api: 4, main: "m.mjs", permissions: ["location:sync"], contributes: { locations: [{ id: "space", title: "Our wiki", fields: [] }] } });
  vi.resetModules();
  const { settings } = await import("../src/settings");
  Object.assign(settings, { addons: ["wiki"] });
  vi.mocked((await import("@tauri-apps/api/core")).invoke).mockImplementation(async (command) => {
    if (command === "synced_folder_choices") return { providers: [], folders: [], vaults: [] };
    if (command === "addons_list") return new Promise((r) => setTimeout(() => r([{ folder: "wiki", dir: "/wiki", manifest }]), 50));
    return null;
  });
  const layout = await import("./on-screen");
  layout.onHome();
  const anchor = document.body.appendChild(document.createElement("button"));
  await (await import("../src/cloud-locations-menu")).cloudLocationsMenu(anchor, { pressed: vi.fn(), settled: vi.fn() }, vi.fn());
  expect([...document.querySelectorAll('[role="menuitem"]')].map((b) => b.firstElementChild?.textContent)).toContain("Our wiki…");
});

it("opens a detected vault as inert source, without sending its notes to the editor", async () => {
  onHome();
  const vault = "/Notes";
  const text = "---\ntags: [work]\n---\n[[Page]] ![[image.png]]\n<script>fail()</script><img src=x>";
  vi.mocked(invoke).mockImplementation(async (command) => {
    if (command === "synced_folder_choices") return { providers: [], folders: [], vaults: [vault] };
    if (command === "choose_synced_folder") return vault;
    if (command === "open_synced_markdown") return { name: "Note.md", text, session: "test" };
    throw new Error(String(command));
  });
  const anchor = document.body.appendChild(document.createElement("button"));
  const edit = vi.fn();
  await cloudLocationsMenu(anchor, { pressed: vi.fn(), settled: vi.fn() }, edit);
  [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find(b => b.textContent?.includes("Obsidian vault: Notes"))!.click();
  await vi.waitFor(() => expect(document.querySelector<HTMLTextAreaElement>('textarea.licences-text')?.value).toBe(text));
  expect(document.querySelector('textarea.licences-text')!.children).toHaveLength(0);
  expect(edit).not.toHaveBeenCalled();
});
