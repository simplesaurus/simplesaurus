// @vitest-environment jsdom
// The developer panel (src/dev-panel.ts) and the words it puts the layout
// machine's state in (src/layout-describe.ts): a layout in a line, the
// events that lead on from it, and the panel following its settings.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => []) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { describeEvent, describeLayout, nextFrom } from "../src/layout-describe";
import { initialGuestLayout, initialLayout, type Layout } from "../src/layout/layout";
import { docId, settingsSection } from "../src/layout/kinds";
import { step } from "../src/layout/step";
import { layoutNow, send } from "../src/layout-driver";
import { layoutLines, startDevPanel } from "../src/dev-panel";
import { update } from "../src/settings";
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

  it("is every kind of event the machine would act on there, and no other", () => {
    expect(kinds(home)).toContain("openDocument");
    expect(kinds(home)).toContain("showTrash");
    // Nothing is open to close, and the home page has no panels.
    expect(kinds(home)).not.toContain("closeWindow");
    expect(kinds(home)).not.toContain("openPanel");
    expect(kinds(inDocument)).toContain("back");
    expect(kinds(inDocument)).not.toContain("showTrash");
  });

  it("lists the variants of a kind that lead on, with the layout the first gives", () => {
    const panel = nextFrom(inDocument).find((n) => n.event === "openPanel")!;
    expect(panel.variants).toEqual(["attachments", "citations", "history"]);
    expect(panel.to).toBe("document notes.md (library, saved, private) · left attachments");
    expect(nextFrom(inDocument).find((n) => n.event === "back")).toEqual({ event: "back", variants: [], to: "home (all, documents)" });
  });

  it("agrees with the machine: each one changes the layout", () => {
    for (const l of [home, inDocument, initialGuestLayout()]) for (const n of nextFrom(l)) expect(n.to, n.event).not.toBe("");
    // Nothing leads on from a window that has closed.
    expect(nextFrom({ kind: "library", screen: { kind: "closed" }, windows: [], menu: null })).toEqual([]);
  });
});

describe("the developer panel", () => {
  const panel = () => document.querySelector<HTMLElement>(".dev-panel");
  beforeEach(() => {
    onHome();
    startDevPanel();
  });
  afterEach(async () => {
    await update({ devPanel: false, devLayout: true, devContent: true, devSpeed: true });
    document.body.replaceChildren();
  });

  it("is off until its setting is on, and gone when it is off again", async () => {
    expect(panel()).toBeNull();
    await update({ devPanel: true });
    expect(panel()).not.toBeNull();
    await update({ devPanel: false });
    expect(panel()).toBeNull();
  });

  it("is text alone: nothing in it to press", async () => {
    await update({ devPanel: true });
    expect(panel()!.children.length).toBe(0);
  });

  it("shows the parts its settings choose", async () => {
    await update({ devPanel: true });
    const titles = () => panel()!.textContent!.split("\n").filter((l) => /^[A-Z]+$/.test(l));
    expect(titles()).toEqual(["LAYOUT", "CONTENT", "SPEED"]);
    await update({ devContent: false, devSpeed: false });
    expect(titles()).toEqual(["LAYOUT"]);
  });

  it("times commands only while its Speed part shows", async () => {
    await invoke("list_docs");
    expect(commandTimes().count).toBe(0);
    await update({ devPanel: true });
    await invoke("list_docs");
    await Promise.resolve();
    // (Saving the setting is a command too.)
    expect(commandTimes().byCommand.get("list_docs")?.count).toBe(1);
    await update({ devSpeed: false });
    expect(commandTimes().count).toBe(0);
  });

  it("says the layout now, the one before and the event between, as soon as the layout changes", async () => {
    await update({ devPanel: true });
    onDocument("notes.md");
    send({ kind: "openPanel", panel: { kind: "citations" } });
    const lines = Object.fromEntries(layoutLines().map((l) => [l.slice(0, 8).trim(), l.slice(10)]));
    expect(lines.was).toBe("document notes.md (library, saved, private)");
    expect(lines.by).toBe("openPanel citations");
    expect(lines.now).toBe(describeLayout(layoutNow()));
    expect(panel()!.textContent).toContain("now  document notes.md (library, saved, private) · right citations");
    // It is not a window of the layout: showing it changed nothing.
    expect(layoutNow().windows).toEqual([]);
  });
});
