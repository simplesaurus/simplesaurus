// @vitest-environment jsdom
// Over a bar that scrolls sideways, the wheel scrolls the bar and never the page.

import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { installSideScroll } from "../src/ui";

installSideScroll();

function bar(scrollWidth: number, clientWidth: number) {
  const row = document.createElement("div");
  row.className = "folder-row";
  const tab = document.createElement("button");
  row.append(tab);
  document.body.append(row);
  Object.defineProperty(row, "scrollWidth", { value: scrollWidth });
  Object.defineProperty(row, "clientWidth", { value: clientWidth });
  return { row, tab };
}

const wheel = (on: Element, deltaY: number, deltaX = 0) => {
  const e = new WheelEvent("wheel", { deltaY, deltaX, bubbles: true, cancelable: true });
  on.dispatchEvent(e);
  return e;
};

describe("side scroll", () => {
  it("turns the wheel into sideways scrolling and keeps the page still", () => {
    const { row, tab } = bar(800, 300);
    const e = wheel(tab, 40);
    expect(e.defaultPrevented).toBe(true);
    expect(row.scrollLeft).toBe(40);
  });

  it("keeps the page still at the bar's end too", () => {
    const { row, tab } = bar(800, 300);
    row.scrollLeft = 0;
    expect(wheel(tab, -40).defaultPrevented).toBe(true);
  });

  it("leaves the wheel to the page when the bar's contents fit", () => {
    const { tab } = bar(300, 300);
    expect(wheel(tab, 40).defaultPrevented).toBe(false);
  });

  it("leaves anything that isn't a bar alone", () => {
    const p = document.createElement("p");
    document.body.append(p);
    expect(wheel(p, 40).defaultPrevented).toBe(false);
  });
});
