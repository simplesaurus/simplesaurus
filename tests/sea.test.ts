// @vitest-environment jsdom
// The sea theme (src/sea.ts): off, it leaves nothing in the window; each
// level has at least what the one below it has; and whatever is on screen
// takes no clicks and says nothing to a screen reader.
import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { SCENES, clipAround, depthText, scene, setSea, type Kind } from "../src/sea";
import { SEA_LEVELS, seaLevel, settings, update } from "../src/settings";

const layers = () => document.querySelectorAll(".sea");
afterEach(() => setSea(0));

describe("the sea theme's levels", () => {
  it("has a scene for every name on the slider, and nothing at Off", () => {
    expect(SCENES).toHaveLength(SEA_LEVELS.length);
    expect(scene(0)).toEqual([]);
    expect(Object.values(SCENES[0]!).every((n) => n === 0)).toBe(true);
  });

  it("has at least as much of everything at each level as at the one below", () => {
    for (let level = 1; level < SCENES.length; level++) {
      for (const kind of Object.keys(SCENES[level]!) as Kind[]) expect(SCENES[level]![kind], `${kind} at ${level}`).toBeGreaterThanOrEqual(SCENES[level - 1]![kind]);
      expect(scene(level).length, `level ${level}`).toBeGreaterThan(scene(level - 1).length);
    }
  });

  it("draws a level the same way every time", () => {
    const drawn = (level: number) => scene(level).map((e) => e.outerHTML);
    expect(drawn(3)).toEqual(drawn(3));
  });

  it("keeps bubbles and seaweed beside the page at the first level", () => {
    for (const e of scene(1)) {
      const x = parseFloat(e.style.getPropertyValue("--x"));
      expect(x <= 14 || x >= 86, `${e.className} at ${x}%`).toBe(true);
    }
  });

  it("reads any saved value as a level", () => {
    expect([0, 3, 5, 9, -2, 2.6, "4", "deep", null, undefined].map(seaLevel)).toEqual([0, 3, 5, 5, 0, 3, 4, 0, 0, 0]);
  });
});

describe("the sea on screen", () => {
  it("is one layer that a screen reader skips, marked with its level", () => {
    setSea(3);
    expect(layers()).toHaveLength(1);
    expect(layers()[0]!.getAttribute("aria-hidden")).toBe("true");
    expect(document.documentElement.dataset.sea).toBe("3");
    expect(document.querySelectorAll(".sea .sea-plesiosaur")).toHaveLength(SCENES[3]!.plesiosaurs);
    // Another level replaces it.
    setSea(5);
    expect(layers()).toHaveLength(1);
    expect(document.documentElement.dataset.sea).toBe("5");
  });

  it("leaves nothing behind when turned off", () => {
    setSea(5);
    setSea(0);
    expect(layers()).toHaveLength(0);
    expect(document.documentElement.dataset.sea).toBeUndefined();
    // A press lets no bubbles go any more.
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(document.querySelectorAll(".sea-pop")).toHaveLength(0);
  });

  it("lets bubbles go where the window is pressed, from Open sea on", () => {
    setSea(2);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(document.querySelectorAll(".sea-pop")).toHaveLength(0);
    setSea(3);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(document.querySelectorAll(".sea-pop").length).toBeGreaterThan(0);
  });

  it("lets a bubble go from the text cursor as a document is typed in, at The abyss", () => {
    const page = document.createElement("div");
    page.className = "ProseMirror";
    page.textContent = "words";
    document.body.append(page);
    const range = document.createRange();
    range.selectNodeContents(page);
    // (jsdom lays nothing out: the cursor is given a place.)
    range.getClientRects = () => [{ left: 120, top: 80 }] as unknown as DOMRectList;
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    vi.spyOn(window.getSelection()!, "getRangeAt").mockReturnValue(range);
    const key = () => page.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    setSea(4);
    key();
    expect(document.querySelectorAll(".sea-pop")).toHaveLength(0);
    setSea(5);
    key();
    expect(document.querySelectorAll(".sea-pop")).toHaveLength(3);
    page.remove();
    vi.restoreAllMocks();
  });

  it("leaves the open document clear until The abyss", () => {
    const root = document.createElement("div");
    root.className = "editor-root";
    const page = document.createElement("div");
    page.className = "ProseMirror";
    root.append(page);
    document.body.append(root);
    // (jsdom lays nothing out: the page and its scroller are given places.)
    page.getBoundingClientRect = () => ({ left: 200, right: 1000, top: -400, bottom: 5000, width: 800, height: 5400 }) as DOMRect;
    root.getBoundingClientRect = () => ({ left: 0, right: 1280, top: 110, bottom: 880, width: 1280, height: 770 }) as DOMRect;
    for (const level of [1, 2, 3, 4]) {
      setSea(level);
      // The page's width, the scroller's height: cut out.
      expect(document.querySelector<HTMLElement>(".sea")!.style.clipPath, `level ${level}`).toBe(clipAround([{ left: 200, right: 1000, top: 110, bottom: 880 }]));
    }
    setSea(5);
    expect(document.querySelector<HTMLElement>(".sea")!.style.clipPath).toBe("");
    // With no document open (the home page) nothing is cut out.
    root.remove();
    setSea(3);
    expect(document.querySelector<HTMLElement>(".sea")!.style.clipPath).toBe("");
  });

  it("leaves the home page's thumbnails clear until The abyss, as much of each as shows", () => {
    const home = document.createElement("div");
    home.className = "home";
    home.innerHTML = `<div class="home-scroll"><div class="thumb" id="shown"></div><div class="thumb" id="half"></div><div class="thumb" id="below"></div></div>`;
    document.body.append(home);
    const at = (sel: string, left: number, top: number, right: number, bottom: number) => (home.querySelector(sel)!.getBoundingClientRect = () => ({ left, top, right, bottom, width: right - left, height: bottom - top }) as DOMRect);
    at(".home-scroll", 0, 60, 1280, 880);
    at("#shown", 200, 500, 400, 720);
    at("#half", 420, 20, 620, 240);
    at("#below", 200, 900, 400, 1120);
    setSea(4);
    // One whole, one from where the scroller starts, and not the one scrolled out of sight.
    expect(document.querySelector<HTMLElement>(".sea")!.style.clipPath).toBe(
      clipAround([
        { left: 200, top: 500, right: 400, bottom: 720 },
        { left: 420, top: 60, right: 620, bottom: 240 },
      ]),
    );
    setSea(5);
    expect(document.querySelector<HTMLElement>(".sea")!.style.clipPath).toBe("");
    // Behind an open document the home page is parked: its thumbnails cut nothing.
    home.classList.add("parked");
    setSea(4);
    expect(document.querySelector<HTMLElement>(".sea")!.style.clipPath).toBe("");
    home.remove();
  });

  it("cuts each hole out of the whole layer", () => {
    expect(clipAround([])).toBe("");
    expect(clipAround([{ left: 10, top: 20, right: 30, bottom: 40 }])).toBe("polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, 10px 20px, 10px 40px, 30px 40px, 30px 20px, 10px 20px, 0 0)");
  });

  it("says how deep a document is scrolled", () => {
    expect(depthText(0)).toBe("Depth 0 m");
    expect(depthText(4960)).toBe("Depth 1,240 m");
  });
});

describe("the Sea theme setting", () => {
  it("is off until chosen, and changing it doesn't make an open document measure itself again", async () => {
    expect(settings.seaTheme).toBe(0);
    const heard: Event[] = [];
    window.addEventListener("simplesaurus:settings", (e) => heard.push(e));
    await update({ seaTheme: 2 });
    expect(heard).toHaveLength(0);
    await vi.waitFor(() => expect(document.documentElement.dataset.sea).toBe("2"));
    await update({ seaTheme: 0 });
    await vi.waitFor(() => expect(layers()).toHaveLength(0));
  });
});
