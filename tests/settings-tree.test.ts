// @vitest-environment jsdom
// The Settings window (src/settings.ts): its sections as a tree, with the
// groups of the section shown listed under it; the search across every
// section; and the editor's settings reaching the window and the minimap.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "library_path" ? "/library" : cmd === "update_status" ? { version: "1.0.0", enabled: false, managed: false } : cmd === "diagram_skill_on" ? true : [])),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn(async () => null) }));
import { AI_FEATURES, ZEN_FEATURES, matches, openSettings, settings, update, zenHides } from "../src/settings";
import { MINIMAP_WIDTHS, stripPlace, type Across } from "../src/minimap";
import { onDocument } from "./on-screen";

const dialog = () => document.querySelector<HTMLElement>(".settings-dialog")!;
const navButtons = () => [...dialog().querySelectorAll<HTMLButtonElement>(".settings-nav button")];
const current = () => navButtons().filter((b) => b.getAttribute("aria-current") === "true");
const titles = () => [...dialog().querySelectorAll(".settings-pane .setting-title")].map((t) => t.textContent);
const press = (text: string) => navButtons().find((b) => b.textContent === text && !b.closest("[hidden]"))!.click();
const type = (q: string) => {
  const box = dialog().querySelector<HTMLInputElement>(".settings-search")!;
  box.value = q;
  box.dispatchEvent(new Event("input"));
};

// A window is drawn only where the layout has a place for it: over a document.
beforeEach(() => onDocument());

afterEach(() => {
  document.body.replaceChildren();
  localStorage.clear();
});

describe("the Settings window's tree", () => {
  it("opens every section there was before the tree by its old name", async () => {
    for (const [id, name] of Object.entries({ general: "General", appearance: "Appearance", writing: "Writing", citations: "Citations", history: "History & sync", sharing: "Sharing", organisation: "Organisation", "local-ai": "Local AI", updates: "Updates", "whats-new": "What's new", help: "Help", agents: "Agents" })) {
      await openSettings(id);
      expect(dialog().querySelector(".settings-pane-title")?.textContent, id).toBe(name);
      document.body.replaceChildren();
      onDocument();
    }
  });

  it("lists a section's groups under it only while it is shown", async () => {
    await openSettings("general");
    const groups = () => [...dialog().querySelectorAll<HTMLElement>(".settings-nav-groups")].filter((g) => !g.hidden).map((g) => [...g.querySelectorAll("button")].map((b) => b.textContent));
    expect(groups()).toEqual([]);
    press("Editor");
    expect(groups()).toEqual([["Text", "Pages", "Minimap", "Side panels", "Accessibility", "Code blocks", "Handwriting", "Previews"]]);
    expect(navButtons().find((b) => b.textContent === "Editor")!.getAttribute("aria-expanded")).toBe("true");
    press("Writing");
    expect(groups()).toEqual([["Spelling and grammar", "Word packs", "Completion", "Word count"]]);
    expect(navButtons().find((b) => b.textContent === "Editor")!.getAttribute("aria-expanded")).toBe("false");
  });

  it("marks one place as where you are: the group, or a section without groups", async () => {
    await openSettings("general");
    expect(current().map((b) => b.textContent)).toEqual(["General"]);
    press("Editor");
    expect(current().map((b) => b.textContent)).toEqual(["Text"]);
    press("Minimap");
    expect(current().map((b) => b.textContent)).toEqual(["Minimap"]);
    // The whole section is on its page, each group under its heading.
    expect([...dialog().querySelectorAll(".settings-pane .settings-group")].map((h) => h.textContent)).toEqual(["Text", "Pages", "Minimap", "Side panels", "Accessibility", "Code blocks", "Handwriting", "Previews"]);
    expect(titles()).toContain("Side");
  });

  it("has no two settings of the same name in a group", async () => {
    await openSettings("general");
    for (const b of navButtons().filter((x) => !x.dataset.group)) {
      b.click();
      const seen = new Set<string>();
      let group = "";
      for (const node of dialog().querySelectorAll(".settings-pane .settings-group, .settings-pane .setting-title")) {
        if (node.classList.contains("settings-group")) group = node.textContent ?? "";
        else {
          const key = `${group}/${node.textContent}`;
          expect(seen.has(key), `${b.textContent}: ${key}`).toBe(false);
          seen.add(key);
        }
      }
    }
  });
});

describe("searching Settings", () => {
  it("matches every word, in any order and case", () => {
    expect(matches("minimap side", "Editor", "Minimap", "Side Which side of the window")).toBe(true);
    expect(matches("SIDE mini", "Editor", "Minimap", "Side")).toBe(true);
    expect(matches("minimap theme", "Editor", "Minimap", "Side")).toBe(false);
  });

  it("finds a setting in whichever section it is, and says where", async () => {
    await openSettings("general");
    type("wrap lines");
    expect(titles()).toEqual(["Wrap long lines"]);
    expect([...dialog().querySelectorAll(".settings-crumb")].map((c) => c.textContent)).toEqual(["Editor › Code blocks"]);
    expect(dialog().querySelector(".settings-pane-intro")?.textContent).toBe("1 result for “wrap lines”.");
    // Nothing in the list is marked while results are shown.
    expect(current()).toEqual([]);
  });

  it("finds a whole group by its name, and a section by its own", async () => {
    await openSettings("general");
    type("minimap");
    // (And what Zen mode can keep: its own row for the minimap.)
    expect(titles()).toEqual(["Show a minimap", "Side", "Width", "Show section titles", "Show marks", "Fade when not in use", "Minimap"]);
    type("citations");
    expect(titles()).toEqual(expect.arrayContaining(["Citation style", "Look up URLs with Citoid", "Count in-text citations"]));
  });

  it("says when nothing matches", async () => {
    await openSettings("general");
    type("zzzz");
    expect(titles()).toEqual([]);
    expect(dialog().querySelector(".settings-pane-intro")?.textContent).toBe("Nothing in Settings matches “zzzz”.");
  });

  it("goes to where a result is, and back to the section when the search is emptied", async () => {
    await openSettings("general");
    type("fade");
    dialog().querySelector<HTMLButtonElement>(".settings-crumb")!.click();
    expect(dialog().querySelector(".settings-pane-title")?.textContent).toBe("Editor");
    expect(current().map((b) => b.textContent)).toEqual(["Minimap"]);
    expect(dialog().querySelector<HTMLInputElement>(".settings-search")!.value).toBe("");
    // The same rows, back on their page with the rest.
    expect(titles()).toEqual(expect.arrayContaining(["Text size", "Fade when not in use", "Preview figures"]));
    type("fade");
    type("");
    expect(dialog().querySelector(".settings-pane-title")?.textContent).toBe("Editor");
  });
});

describe("the editor's settings", () => {
  it("reach the window, where the stylesheet reads them", async () => {
    await update({ lineSpacing: "relaxed", textWidth: "wide", codeLineNumbers: true, codeWrap: true });
    expect({ ...document.documentElement.dataset }).toMatchObject({ lineSpacing: "relaxed", textWidth: "wide", codeNumbers: "true", codeWrap: "true" });
    await update({ lineSpacing: "normal", textWidth: "normal", codeLineNumbers: false, codeWrap: false });
    expect({ ...document.documentElement.dataset }).toMatchObject({ lineSpacing: "normal", codeNumbers: "false" });
  });

  it("defaults to top-bar labels and applies each choice before saving it", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    await openSettings("editor");
    const title = [...dialog().querySelectorAll(".settings-pane .setting-title")].find((t) => t.textContent === "Show top-bar labels")!;
    const box = dialog().querySelector<HTMLInputElement>(`input[aria-labelledby="${title.id}"]`)!;
    expect(box.checked).toBe(true);
    for (const enabled of [false, true]) {
      vi.mocked(invoke).mockClear();
      box.click();
      expect(document.documentElement.dataset.toolbarLabels).toBe(String(enabled));
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith("save_settings", { settings: expect.objectContaining({ toolbarLabels: enabled }) }));
    }
  });

  it("tell only the minimap about the minimap's own", async () => {
    const heard: string[] = [];
    const note = (e: Event) => heard.push(e.type);
    for (const t of ["simplesaurus:settings", "simplesaurus:minimap", "resize"]) window.addEventListener(t, note);
    await update({ minimapSide: "left" });
    await update({ minimapSize: "large", minimapMarks: false, minimapFade: true });
    expect(heard).toEqual(["simplesaurus:minimap", "simplesaurus:minimap"]);
    expect(settings.minimapSide).toBe("left");
    heard.length = 0;
    // A code block measures its lines again; the document checks its pages.
    await update({ codeWrap: true });
    expect(heard.sort()).toEqual(["resize", "simplesaurus:settings"]);
    for (const t of ["simplesaurus:settings", "simplesaurus:minimap", "resize"]) window.removeEventListener(t, note);
  });

  it("are changed by their rows in Settings", async () => {
    await update({ minimapSide: "right" });
    await openSettings("editor");
    const side = [...dialog().querySelectorAll(".setting")].find((r) => r.querySelector(".setting-title")?.textContent === "Side")!;
    [...side.querySelectorAll("button")].find((b) => b.textContent === "Left")!.click();
    await Promise.resolve();
    expect(settings.minimapSide).toBe("left");
  });
});

describe("the minimap's side", () => {
  // A 1200px window: a 16px scrollbar at the right, the page from 250 to 1050.
  const window1200: Across = { left: 0, right: 1200, scrollbar: 16, pageLeft: 250, pageRight: 1050 };

  it("takes the room on its side of the page, clear of the scrollbar on the right", () => {
    expect(stripPlace("right", window1200)).toEqual({ width: 96, inset: 28 });
    expect(stripPlace("left", window1200)).toEqual({ width: 96, inset: 12 });
  });

  it("is as wide as Settings allows, and no wider than the room", () => {
    expect(stripPlace("right", window1200, MINIMAP_WIDTHS.small).width).toBe(64);
    expect(stripPlace("left", window1200, MINIMAP_WIDTHS.large).width).toBe(136);
    // Notes beside the page push it left: less room there, the same on the right.
    const withNotes: Across = { ...window1200, pageLeft: 90, pageRight: 890 };
    expect(stripPlace("left", withNotes).width).toBe(66);
    expect(stripPlace("right", withNotes).width).toBe(96);
  });

  it("is hidden on a side with no room for it", () => {
    expect(stripPlace("left", { ...window1200, pageLeft: 40 }).width).toBe(0);
    expect(stripPlace("right", { ...window1200, pageRight: 1150 }).width).toBe(0);
  });
});

describe("Disable all AI", () => {
  afterEach(() => update({ aiOff: false, claudeButton: true, aiTextPrediction: false }));

  it("turns every AI feature off with one switch and brings each back as it was chosen", async () => {
    await update({ aiTextPrediction: true, claudeButton: true, claudeAiStatement: false });
    const saved = vi.mocked((await import("@tauri-apps/api/core")).invoke);
    await update({ aiOff: true });
    for (const k of AI_FEATURES) expect(settings[k], k).toBe(false);
    // What is saved is the one switch: the features stay as they were chosen.
    const written = saved.mock.calls.filter(([cmd]) => cmd === "save_settings").at(-1)![1] as { settings: typeof settings };
    expect(written.settings).toMatchObject({ aiOff: true, aiTextPrediction: true, claudeButton: true, claudeAiStatement: false });
    // A feature's own setting changed meanwhile doesn't turn it on.
    await update({ aiSourceEvaluator: true });
    expect(settings.aiSourceEvaluator).toBe(false);
    await update({ aiOff: false });
    expect(settings).toMatchObject({ aiTextPrediction: true, claudeButton: true, claudeAiStatement: false, aiSourceEvaluator: true });
    await update({ aiSourceEvaluator: false });
  });

  it("is the first row of Settings, and takes the AI sections and their settings out of the window", async () => {
    await openSettings("general");
    const names = () => navButtons().filter((b) => !b.dataset.group).map((b) => b.textContent);
    expect(titles()[0]).toBe("AI features");
    expect(names()).toEqual(expect.arrayContaining(["Local AI", "Agents"]));
    const button = () => dialog().querySelector<HTMLButtonElement>(".settings-pane .setting button")!;
    expect(button().textContent).toBe("Disable all AI");
    button().click();
    await vi.waitFor(() => expect(button().textContent).toBe("Enable AI"));
    expect(titles()[0]).toBe("AI is disabled");
    expect(names()).not.toEqual(expect.arrayContaining(["Local AI"]));
    expect(names()).not.toEqual(expect.arrayContaining(["Agents"]));
    expect(current().map((b) => b.textContent)).toEqual(["General"]);
    // A search for one of them finds only the row that says why it isn't there.
    type("agent button");
    expect(titles()).toEqual(["AI is disabled"]);
    type("decisions");
    expect(titles()).toEqual(["AI is disabled"]);
    type("larger model");
    expect(titles()).toEqual([]);
    // And back.
    type("");
    button().click();
    await vi.waitFor(() => expect(button().textContent).toBe("Disable all AI"));
    expect(names()).toEqual(expect.arrayContaining(["Local AI", "Agents"]));
  });

  it("opens on General when asked for a section that is hidden", async () => {
    await update({ aiOff: true });
    await openSettings("agents");
    expect(dialog().querySelector(".settings-pane-title")?.textContent).toBe("General");
  });
});

describe("Zen mode", () => {
  afterEach(() => update({ zen: false, zenKeeps: [], grammar: true, wordCompletion: true, minimap: false, figurePreview: true, seaTheme: 0 }));

  it("turns nearly everything off while it is on, and gives each back as it was chosen", async () => {
    await update({ grammar: true, wordCompletion: true, minimap: true, figurePreview: true, seaTheme: 2 });
    await update({ zen: true });
    expect(settings).toMatchObject({ grammar: false, wordCompletion: false, minimap: false, figurePreview: false, seaTheme: 0 });
    expect(document.documentElement.dataset.zenHides?.split(" ")).toEqual(Object.keys(ZEN_FEATURES));
    // Only the mode is saved: the rest stays as chosen.
    const saved = vi.mocked((await import("@tauri-apps/api/core")).invoke).mock.calls.filter(([cmd]) => cmd === "save_settings").at(-1)![1] as { settings: typeof settings };
    expect(saved.settings).toMatchObject({ zen: true, grammar: true, wordCompletion: true, minimap: true, figurePreview: true, seaTheme: 2 });
    await update({ zen: false });
    expect(settings).toMatchObject({ grammar: true, wordCompletion: true, minimap: true, figurePreview: true, seaTheme: 2 });
    expect(document.documentElement.dataset.zenHides).toBeUndefined();
  });

  it("keeps what Settings says to keep, and never turns on what was off", async () => {
    await update({ grammar: true, wordCompletion: false, minimap: true, zenKeeps: ["spelling", "completion", "tools"], zen: true });
    expect(settings).toMatchObject({ grammar: true, wordCompletion: false, minimap: false });
    expect(zenHides("spelling")).toBe(false);
    expect(zenHides("popups")).toBe(true);
    expect(document.documentElement.dataset.zenHides?.split(" ")).toEqual(Object.keys(ZEN_FEATURES).filter((f) => !["spelling", "completion", "tools"].includes(f)));
  });

  it("has a section in Settings with a switch for the mode and one for each thing it can keep", async () => {
    await openSettings("zen");
    expect(dialog().querySelector(".settings-pane-title")?.textContent).toBe("Zen mode");
    expect(titles()).toEqual(["Zen mode", ...Object.values(ZEN_FEATURES).map((f) => f[0])]);
    const boxes = [...dialog().querySelectorAll<HTMLInputElement>(".settings-pane .switch input")];
    expect(boxes.map((b) => b.checked)).toEqual(boxes.map(() => false));
    // Keep spelling, then turn the mode on: spelling stays.
    // (The first switch is the mode's; then one for each feature, in order.)
    boxes[1 + Object.keys(ZEN_FEATURES).indexOf("spelling")]!.click();
    boxes[0]!.click();
    await vi.waitFor(() => expect(settings.zen).toBe(true));
    expect(settings.zenKeeps).toEqual(["spelling"]);
    expect(settings.grammar).toBe(true);
    expect(settings.wordCompletion).toBe(false);
  });

  it("shows a setting as it was chosen, not as the mode has made it for now", async () => {
    await update({ grammar: true, zen: true });
    await openSettings("writing");
    const spelling = [...dialog().querySelectorAll<HTMLElement>(".settings-pane .setting")].find((r) => r.querySelector(".setting-title")?.textContent === "Check spelling and grammar")!;
    expect(spelling.querySelector<HTMLInputElement>("input")!.checked).toBe(true);
    expect(settings.grammar).toBe(false);
  });
});
