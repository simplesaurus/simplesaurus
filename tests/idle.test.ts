// @vitest-environment jsdom
// Idle work where the browser has no requestIdleCallback (WebKit): a turn
// ends on the clock, so a long queue is worked through over many turns
// (src/idle.ts), and the home page's thumbnails never ask the web for an
// image (src/thumb.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { whenIdle } from "../src/idle";
import { thumbnail } from "../src/thumb";

describe("idle work without requestIdleCallback", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("stops when its turn's time is up and carries on in the next turn", () => {
    expect(typeof requestIdleCallback).toBe("undefined");
    // Fifty pieces of work of 4 ms each, as thumbnails are.
    let clock = 0;
    const queue = Array.from({ length: 50 }, (_, i) => i);
    const turns: number[] = [];
    const work = (deadline: { timeRemaining(): number }) => {
      let done = 0;
      while (queue.length && deadline.timeRemaining() > 2) {
        queue.shift();
        clock += 4;
        done++;
      }
      turns.push(done);
      if (queue.length) whenIdle(work, { timeout: 300, wait: 16 }, () => clock);
    };
    whenIdle(work, { timeout: 300, wait: 16 }, () => clock);
    vi.advanceTimersByTime(16);
    expect(turns).toEqual([2]);
    expect(queue.length).toBe(48);
    vi.runAllTimers();
    expect(queue.length).toBe(0);
    expect(turns.length).toBe(25);
  });
});

describe("a document's thumbnail on the home page", () => {
  it("shows its text a moment later, drawn by the scheduler, and never fetches an image from the web", async () => {
    const t = thumbnail("# Notes\n\n![chart](https://tracker.example/pixel.png) Some words.\n");
    document.body.append(t);
    // The sheet is there at once; its text is the scheduler's work.
    expect(t.textContent).toBe("");
    await vi.waitFor(() => expect(t.textContent).toContain("Some words."));
    expect(t.querySelector("img")).toBeNull();
    expect(t.innerHTML).not.toContain("tracker.example");
  });
});
