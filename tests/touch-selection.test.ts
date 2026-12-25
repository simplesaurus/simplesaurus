// @vitest-environment jsdom
// Selecting with a finger (src/touch-selection.ts): whose press it was, and
// where it is needed. scripts/touch-selection-check.mjs does the dragging,
// in a real browser.
import { expect, it } from "vitest";
import { Finger, watchFinger } from "../src/finger";
import { drawsNone } from "../src/touch-selection";

const at = (pointerType: string, timeStamp: number, pointerId = 1) => ({ pointerType, timeStamp, pointerId });

it("a finger's press is a finger's, and a mouse's or a pen's isn't", () => {
  const f = new Finger();
  expect(f.last).toBe(false);
  f.pressed(at("touch", 1000));
  expect(f.last).toBe(true);
  f.up(at("touch", 1100));
  for (const kind of ["mouse", "pen"]) {
    f.pressed(at(kind, 2000));
    expect(f.last).toBe(false);
  }
});

it("the mouse's press WebKitGTK sends after a tap, or during a long press, is the finger's", () => {
  const f = new Finger();
  f.pressed(at("touch", 1000));
  f.pressed(at("mouse", 1600, 2));
  expect(f.last).toBe(true);
  f.up(at("mouse", 1650, 2));
  f.up(at("touch", 1700));
  f.pressed(at("mouse", 1710, 2));
  expect(f.last).toBe(true);
  f.pressed(at("mouse", 2300, 2));
  expect(f.last).toBe(false);
});

it("handles are drawn only where the web engine draws none", () => {
  expect(drawsNone("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")).toBe(true);
  for (const has of [
    "Mozilla/5.0 (Linux; Android 16) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36",
    "Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Gecko/20100101 Firefox/145.0",
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko)",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/19.0 Mobile/15E148 Safari/604.1",
  ])
    expect(drawsNone(has), has).toBe(false);
});

it("the page says a finger is being used once it lifts, until a mouse really is", () => {
  watchFinger();
  const fire = (type: string, pointerType: string, timeStamp: number) => {
    const e = new MouseEvent(type, { bubbles: true });
    for (const [k, value] of Object.entries({ pointerType, timeStamp, pointerId: pointerType === "touch" ? 1 : 2 })) Object.defineProperty(e, k, { value });
    document.body.dispatchEvent(e);
    return document.documentElement.hasAttribute("data-touch");
  };
  expect(fire("pointermove", "mouse", 500)).toBe(false);
  expect(fire("pointerdown", "touch", 1000)).toBe(false);
  expect(fire("pointerup", "touch", 1080)).toBe(true);
  // The tap's own.
  expect(fire("pointermove", "mouse", 1090)).toBe(true);
  expect(fire("pointerdown", "mouse", 1091)).toBe(true);
  expect(fire("pointerup", "mouse", 1092)).toBe(true);
  expect(fire("pointermove", "mouse", 3000)).toBe(false);
});
