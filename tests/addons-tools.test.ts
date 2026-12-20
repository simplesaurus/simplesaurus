// @vitest-environment jsdom
// The Tools panel with more than one add-on (src/addons/panel.ts): each
// page is kept while another is looked at, they can be shown together, and
// each is answered by its own add-on.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { onDocument } from "./on-screen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { addonHost, loadAddons } from "../src/addons/app";
import { closeTools, isToolsOpen, openTools } from "../src/addons/panel";
import { layoutNow } from "../src/layout-driver";
import { settings } from "../src/settings";

const manifest = (id: string, title: string) => JSON.stringify({ id, name: `${title} add-on`, version: "0.1.0", api: 1, main: "main.mjs", description: "x", permissions: [], contributes: { panel: { title, page: "panel.html" } } });

beforeEach(async () => {
  vi.mocked(invoke).mockImplementation(async (cmd) =>
    cmd === "addons_list" ? ["graphs", "protein", "plans"].map((id) => ({ folder: id, dir: `/a/${id}`, manifest: manifest(id, id) })) : cmd === "addon_panel_page" ? "<p>Page</p>" : null);
  settings.addons = ["graphs", "protein"];
  localStorage.clear();
  document.documentElement.dataset["theme"] = "light";
  onDocument();
  document.body.innerHTML = '<div class="editor-page"><div class="editor-body"></div></div>';
  await loadAddons(true);
});
afterEach(() => {
  closeTools();
  vi.restoreAllMocks();
});

const page = (id: string) => document.querySelector<HTMLElement>(`.tools-page[data-addon="${id}"]`);
const frame = (id: string) => page(id)!.querySelector("iframe")!;
const tab = (id: string) => [...document.querySelectorAll<HTMLButtonElement>(".tools-tab")].find((t) => t.textContent === id)!;
const together = () => document.querySelector<HTMLButtonElement>(".tools-together")!;
const addonsChanged = () => dispatchEvent(new Event("simplesaurus:addons-changed"));

describe("two add-ons with a page each", () => {
  it("keep their pages when turned from one to the other: the same frame, never moved or made again", () => {
    openTools("graphs");
    const first = frame("graphs");
    expect(page("protein")).toBeNull();
    tab("protein").click();
    expect(page("graphs")!.hidden).toBe(true);
    expect(page("protein")!.hidden).toBe(false);
    expect(document.querySelectorAll(".tools-panel")).toHaveLength(1);
    expect(layoutNow().screen).toMatchObject({ right: { kind: "addon", addon: "protein" } });
    tab("graphs").click();
    expect(frame("graphs")).toBe(first);
    expect(first.isConnected).toBe(true);
    expect(page("graphs")!.hidden).toBe(false);
  });

  it("are both on screen with Show together, which is remembered and turns back", () => {
    openTools("graphs");
    const first = frame("graphs");
    together().click();
    for (const id of ["graphs", "protein"]) expect(page(id)!.hidden, id).toBe(false);
    expect(frame("graphs")).toBe(first);
    closeTools();
    expect(isToolsOpen()).toBe(false);
    openTools();
    for (const id of ["graphs", "protein"]) expect(page(id)!.hidden, id).toBe(false);
    together().click();
    expect([...document.querySelectorAll<HTMLElement>(".tools-page")].filter((b) => !b.hidden)).toHaveLength(1);
  });

  it("are each answered by their own add-on, and hear only its posts", async () => {
    const ask = vi.spyOn(addonHost, "panelAsk").mockImplementation(async (id) => `from ${id}`);
    openTools("graphs");
    tab("protein").click();
    const heard = { graphs: vi.spyOn(frame("graphs").contentWindow!, "postMessage"), protein: vi.spyOn(frame("protein").contentWindow!, "postMessage") };
    // The hidden one too: work it asked for before goes on.
    dispatchEvent(new MessageEvent("message", { source: frame("graphs").contentWindow, data: { kind: "ask", id: 7, data: { x: 1 } } }));
    await vi.waitFor(() => expect(heard.graphs).toHaveBeenCalledWith({ kind: "answer", id: 7, data: "from graphs" }, "*"));
    expect(ask).toHaveBeenCalledExactlyOnceWith("graphs", { x: 1 });
    const about = (s: typeof heard.graphs) => s.mock.calls.map(([m]) => m as { kind: string }).filter((m) => m.kind !== "theme");
    expect(about(heard.protein)).toEqual([]);
    addonHost.panelPosted("protein", "hello");
    expect(heard.protein).toHaveBeenCalledWith({ kind: "post", data: "hello" }, "*");
    expect(about(heard.graphs)).toHaveLength(1);
  });

  it("stop listening when the panel closes", () => {
    const ask = vi.spyOn(addonHost, "panelAsk").mockResolvedValue(null);
    openTools("graphs");
    const source = frame("graphs").contentWindow;
    closeTools();
    dispatchEvent(new MessageEvent("message", { source, data: { kind: "ask", id: 1, data: null } }));
    expect(ask).not.toHaveBeenCalled();
  });
});

describe("add-ons turned on and off while the panel is open", () => {
  it("the one shown goes, and another's page takes its place; the last one off closes the panel", () => {
    openTools("graphs");
    settings.addons = ["protein"];
    addonsChanged();
    expect(page("graphs")).toBeNull();
    expect(page("protein")!.hidden).toBe(false);
    expect(together().hidden).toBe(true);
    settings.addons = [];
    addonsChanged();
    expect(isToolsOpen()).toBe(false);
  });

  it("one turned on gets a tab, and the page open is left as it is", () => {
    openTools("graphs");
    const first = frame("graphs");
    settings.addons = ["graphs", "protein", "plans"];
    addonsChanged();
    expect(tab("plans")).toBeTruthy();
    expect(frame("graphs")).toBe(first);
  });
});
