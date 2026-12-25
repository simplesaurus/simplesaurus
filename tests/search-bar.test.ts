// @vitest-environment jsdom
// The home page's search bar and the settings that open under it.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { searchBar } from "../src/search-bar";
import { recentSearches, type Search } from "../src/library-search";

const changed = vi.fn<(s: Search) => void>();
const toResults = vi.fn();
let s: ReturnType<typeof searchBar>;
const box = () => s.bar.querySelector("input")!;
const button = (name: string) => [...s.panel.querySelectorAll("button")].find((b) => b.textContent === name)!;
const list = (name: string) => s.panel.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
const choose = (name: string, value: string) => {
  list(name).value = value;
  list(name).dispatchEvent(new Event("change"));
};
const type = (words: string) => {
  box().value = words;
  box().dispatchEvent(new Event("input"));
};
const key = (k: string, on: HTMLElement = box()) => on.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true }));

beforeEach(() => {
  localStorage.clear();
  changed.mockClear();
  toResults.mockClear();
  s = searchBar(changed, toResults);
  document.body.replaceChildren(s.bar, s.panel, document.createElement("main"));
});

describe("the search settings", () => {
  it("open when the bar is pressed, and close with a click elsewhere unless something is searched for", () => {
    const elsewhere = document.querySelector("main")!;
    expect(s.panel.hidden).toBe(true);
    box().focus();
    expect(s.panel.hidden).toBe(false);
    button("Match case").click();
    expect(s.panel.hidden).toBe(false);
    elsewhere.click();
    expect(s.panel.hidden).toBe(true);
    box().dispatchEvent(new Event("pointerdown"));
    type("plan");
    elsewhere.click();
    expect(s.panel.hidden).toBe(false);
  });

  it("change the search, and are cleared without losing the words", () => {
    type("plan");
    button("Allow typos").click();
    button("Images").click();
    choose("Where to look", "title");
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ words: "plan", typos: true, contains: ["images"], place: "title" }));
    expect(button("Images").getAttribute("aria-pressed")).toBe("true");
    button("Clear settings").click();
    expect(s.now()).toMatchObject({ words: "plan", typos: false, contains: [], place: "everywhere" });
    expect(button("Clear settings").hidden).toBe(true);
  });

  it("ask for an amount of time or two days, only as needed", () => {
    const part = (name: string) => s.panel.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`)!;
    const shown = (name: string) => !part(name).closest<HTMLElement>(".search-part")!.hidden;
    box().focus();
    expect([shown("How many"), shown("From this day")]).toEqual([false, false]);
    choose("When", "last");
    expect([shown("How many"), shown("From this day")]).toEqual([true, false]);
    part("How many").value = "3";
    part("How many").dispatchEvent(new Event("input"));
    choose("Hours, days, weeks, months or years", "weeks");
    expect(s.now().when).toEqual({ kind: "last", n: 3, unit: "weeks" });
    choose("When", "between");
    part("From this day").value = "2026-01-05";
    part("From this day").dispatchEvent(new Event("input"));
    expect(s.now().when).toEqual({ kind: "between", from: "2026-01-05", to: "" });
    // Back again: as it was.
    choose("When", "last");
    expect(s.now().when).toEqual({ kind: "last", n: 3, unit: "weeks" });
  });

  it("choose folders to look in or leave out, and take them away again", () => {
    s.folders(["Work", "Work/Old", "Home"]);
    const pick = (name: string) => s.panel.querySelector<HTMLButtonElement>(`.search-folders button[aria-label="${name}"]`)!;
    box().focus();
    button("Choose folders").click();
    pick("Only: Work").click();
    pick("Leave out: Work/Old").click();
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ onlyIn: ["Work"], notIn: ["Work/Old"] }));
    // One folder is one or the other, and the keyboard stays where it was.
    pick("Leave out: Work").click();
    expect(s.now()).toMatchObject({ onlyIn: [], notIn: ["Work/Old", "Work"] });
    expect(document.activeElement).toBe(pick("Leave out: Work"));
    // Its chip takes it away; one that has gone from the library goes too.
    s.panel.querySelector<HTMLButtonElement>('[aria-label="Not Work: take away"]')!.click();
    expect(s.now().notIn).toEqual(["Work/Old"]);
    s.folders(["Work", "Home"]);
    expect(s.now().notIn).toEqual([]);
  });

  it("the folder list is narrowed by typing, and closed first by Escape", () => {
    s.folders(["Work", ...Array.from({ length: 300 }, (_, i) => `Space/Page ${i}`)]);
    box().focus();
    button("Choose folders").click();
    const rows = () => [...s.panel.querySelectorAll(".search-folder")].map((f) => f.textContent);
    expect(rows()).toHaveLength(100);
    expect(rows()[0]).toBe("Work");
    expect(s.panel.textContent).toContain("201 more");
    const narrow = s.panel.querySelector<HTMLInputElement>(".search-narrow")!;
    narrow.value = "page 299";
    narrow.dispatchEvent(new Event("input"));
    expect(rows()).toEqual(["Space › Page 299"]);
    key("Escape", narrow);
    expect([s.panel.querySelector<HTMLElement>(".search-folders")!.hidden, s.panel.hidden]).toEqual([true, false]);
  });

  it("every control has a name", () => {
    for (const c of [...s.bar.querySelectorAll("input, button"), ...s.panel.querySelectorAll("input, select, button")]) expect(c.getAttribute("aria-label") || c.textContent, c.outerHTML).toBeTruthy();
  });
});

describe("the search bar's keys", () => {
  it("Escape closes the settings, then empties the bar", () => {
    box().focus();
    type("plan");
    key("Escape");
    expect([s.panel.hidden, s.now().words]).toEqual([true, "plan"]);
    key("Escape");
    expect(s.now().words).toBe("");
  });

  it("Enter and the down arrow go to the results; only a search that was used is kept", () => {
    type("plan");
    key("ArrowDown");
    expect(toResults).toHaveBeenCalledOnce();
    expect(recentSearches()).toEqual([]);
    key("Enter");
    type("Plan");
    s.used();
    expect(recentSearches()).toEqual(["Plan"]);
    type("");
    button("Plan").click();
    expect(changed).toHaveBeenLastCalledWith(expect.objectContaining({ words: "Plan" }));
  });

  it("keeps the cursor, and the settings shut, when the page is drawn again", () => {
    box().focus();
    type("parcel");
    key("Escape");
    box().setSelectionRange(2, 4);
    s.keepFocus(() => document.body.replaceChildren(s.bar, s.panel));
    expect(document.activeElement).toBe(box());
    expect([box().selectionStart, box().selectionEnd, s.panel.hidden]).toEqual([2, 4, true]);
  });
});
