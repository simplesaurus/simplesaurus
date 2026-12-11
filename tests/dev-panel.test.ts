// @vitest-environment jsdom
// The developer views (src/dev-panel.ts) and the words they put the layout
// machine's state in (src/layout-describe.ts): a layout in a line, the
// events that lead on from it, and the views following their settings.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { describeEvent, describeLayout, nextFrom } from "../src/layout-describe";
import { initialGuestLayout, initialLayout, type Layout } from "../src/layout/layout";
import { docId, settingsSection } from "../src/layout/kinds";
import { step } from "../src/layout/step";
import { layoutNow, send } from "../src/layout-driver";
import { contentLines, layoutLines, startDevPanel, strip } from "../src/dev-panel";
import { loadFor } from "../src/content-driver";
import { settings, update } from "../src/settings";
import { commandTimes, invoke } from "../src/invoke-timing";
import { onDocument, onHome } from "./on-screen";

const home = initialLayout({ kind: "all" });
const inDocument = step(home, { kind: "openDocument", doc: docId("notes.md"), place: "library" });

describe("a layout in words", () => {
  it("names the screen with the facts it carries", () => {
    expect(describeLayout(home)).toBe("home (all, documents)");
    expect(describeLayout(inDocument)).toBe("document notes.md (library, saved, private)");
    expect(describeLayout(initialGuestLayout())).toBe("guest: join (loading)");
  });

  it("adds the panels, the windows from the bottom up, and the menu", () => {
    let l = step(inDocument, { kind: "openPanel", panel: { kind: "citations" } });
    l = step(l, { kind: "openWindow", which: { kind: "settings", section: settingsSection("editor") } });
    expect(describeLayout(l)).toBe("document notes.md (library, saved, private) · right citations · windows settings (editor)");
    expect(describeLayout(step(home, { kind: "openMenu", menu: { kind: "sort" } }))).toBe("home (all, documents) · menu sort");
  });

  it("names an event by its kind and what tells it from others of its kind", () => {
    expect(describeEvent({ kind: "openPanel", panel: { kind: "history" } })).toBe("openPanel history");
    expect(describeEvent({ kind: "answer", yes: false })).toBe("answer no");
    expect(describeEvent({ kind: "saveFailed" })).toBe("saveFailed");
  });
});

describe("what leads on from a layout", () => {
  const kinds = (l: Layout) => nextFrom(l).map((n) => n.event);

  it("is every event the machine would act on there, and no other", () => {
    expect(kinds(home)).toContain("openDocument");
    expect(kinds(home)).toContain("showTrash");
    // Nothing is open to close, and the home page has no panels.
    expect(kinds(home)).not.toContain("closeWindow");
    expect(kinds(home)).not.toContain("openPanel");
    expect(kinds(inDocument)).toContain("back");
    expect(kinds(inDocument)).not.toContain("showTrash");
  });

  it("says for each what it changes: another screen, or what is beside and over this one", () => {
    const from = nextFrom(inDocument);
    expect(from.filter((n) => n.event === "openPanel").map((n) => [n.variant, n.change])).toEqual([
      ["files", "files"],
      ["attachments", "left attachments"],
      ["citations", "right citations"],
      ["history", "right history"],
    ]);
    expect(from.find((n) => n.event === "back")).toEqual({ event: "back", variant: "", to: "home (all, documents)", change: "home (all, documents)" });
    const open = step(inDocument, { kind: "openPanel", panel: { kind: "citations" } });
    expect(nextFrom(open).find((n) => n.event === "closePanel")).toMatchObject({ variant: "right", change: "nothing beside or over it" });
  });

  it("is nothing where nothing leads on", () => {
    expect(nextFrom({ kind: "library", screen: { kind: "closed" }, windows: [], menu: null })).toEqual([]);
  });
});

describe("the developer views", () => {
  const panel = () => document.querySelector<HTMLElement>(".dev-panel");
  const marks = () => [...document.querySelectorAll<HTMLElement>(".dev-mark")].map((m) => m.textContent);
  const off = { devLayout: false, devContent: false, devSpeed: false };
  beforeEach(() => {
    onHome();
    startDevPanel();
  });
  afterEach(async () => {
    await update(off);
    document.body.replaceChildren();
  });

  it("are all off until turned on, and gone when off again", async () => {
    expect([settings.devLayout, settings.devContent, settings.devSpeed]).toEqual([false, false, false]);
    expect(panel()).toBeNull();
    await update({ devContent: true });
    expect(panel()).not.toBeNull();
    await update(off);
    expect(panel()).toBeNull();
    expect(document.querySelector(".dev-marks")).toBeNull();
  });

  it("are text alone: nothing in them to press", async () => {
    await update({ devLayout: true, devContent: true, devSpeed: true });
    expect(panel()!.children.length).toBe(0);
    expect(document.querySelectorAll(".dev-marks button, .dev-marks a").length).toBe(0);
  });

  it("show the parts their settings choose", async () => {
    await update({ devLayout: true, devContent: true, devSpeed: true });
    const titles = () => panel()!.textContent!.split("\n").filter((l) => /^[A-Z]+$/.test(l));
    expect(titles()).toEqual(["LAYOUT", "CONTENT", "SPEED"]);
    await update({ devContent: false, devSpeed: false });
    expect(titles()).toEqual(["LAYOUT"]);
  });

  it("time commands only while Speed shows", async () => {
    await invoke("list_docs");
    expect(commandTimes().count).toBe(0);
    await update({ devSpeed: true });
    await invoke("list_docs");
    await Promise.resolve();
    expect(commandTimes().byCommand.get("list_docs")?.count).toBe(1);
    await update({ devSpeed: false });
    expect(commandTimes().count).toBe(0);
  });

  it("draw the content scheduler: its places for loads, its tasks, its slices and what ended", async () => {
    expect(strip([0, 4, 8, 15.9, 16, 400], 8)).toBe("▁▃▅███");
    await update({ devContent: true });
    onDocument("notes.md");
    let finish: (text: string) => void = () => {};
    const got = loadFor({ kind: "documentText", doc: docId("notes.md") }, () => new Promise<string>((r) => (finish = r)));
    await new Promise((r) => setTimeout(r, 20));
    const text = () => contentLines().join("\n");
    expect(text()).toContain("[#··] 1 of 3 places: documentText:notes.md");
    expect(text()).toMatch(/screen +loading +documentText:notes\.md/);
    finish("the text");
    await got;
    expect(text()).toContain("[···] 0 of 3 places");
    expect(text()).toMatch(/ended  done +\d+ ms  documentText:notes\.md/);
    expect(text()).toMatch(/slices  [▁▂▃▄▅▆▇█]+  last \d+; \d+ started late/);
    // Off, the scheduler is no longer watched and what was seen is forgotten.
    await update({ devContent: false });
    expect(contentLines().join("\n")).toContain("(none since this was shown)");
  });

  it("say the layout now, the one before and the event between", async () => {
    await update({ devLayout: true });
    onDocument("notes.md");
    send({ kind: "openPanel", panel: { kind: "citations" } });
    const lines = Object.fromEntries(layoutLines().map((l) => [l.slice(0, 8).trim(), l.slice(10)]));
    expect(lines.was).toBe("document notes.md (library, saved, private)");
    expect(lines.by).toBe("openPanel citations");
    expect(lines.now).toBe(describeLayout(layoutNow()));
    // They are not windows of the layout: showing them changed nothing.
    expect(layoutNow().windows).toEqual([]);
  });

  it("write a transition beside the button that sends it, and only one the machine would act on", async () => {
    // jsdom lays nothing out: a button is given a place, and is what is under it.
    const button = (cls: string, title: string) => {
      const b = document.createElement("button");
      b.className = cls;
      b.title = title;
      b.getBoundingClientRect = () => new DOMRect(100, 10, 60, 24);
      return b;
    };
    const bar = document.createElement("div");
    bar.className = "doc-bar";
    const back = button("icon-button", "Back to documents");
    const bin = button("trash-bin", "Trash (empty)");
    bar.append(back);
    document.body.append(bar, bin);
    document.elementFromPoint = () => back;
    onDocument("notes.md");
    await update({ devLayout: true });
    expect(marks()).toEqual(["back\n→ home (all, documents)"]);
    // What has no button on screen is listed in the corner.
    expect(panel()!.textContent).toContain("openPanel (files, attachments, citations, history): files");
    expect(panel()!.textContent).not.toContain("→  back:");
    // On the home page the bin's event leads on, and Back's does not.
    document.elementFromPoint = () => bin;
    onHome();
    await new Promise((r) => setTimeout(r, 5));
    expect(marks()).toEqual(["showTrash\n→ home (all, trash)"]);
  });
});
