// @vitest-environment jsdom
// Content loaded ahead of being asked for (src/ahead.ts): the pointer
// resting on a card starts its document's text. What must hold for that
// to be safe: one load at a time, taken once and only for the same thing,
// never old, never a failure passed on, and forgotten when told.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AHEAD_MS, forgetAhead, hasAhead, loadAhead, takeAhead } from "../src/ahead";

/** Long enough for the scheduler to give a hint its turn. */
const turn = () => new Promise((r) => setTimeout(r, 20));
const again = () => Promise.resolve("read afresh");

beforeEach(() => forgetAhead("text"));
afterEach(() => vi.restoreAllMocks());

describe("content loaded ahead", () => {
  it("is there to take by the time it is asked for, and is taken once", async () => {
    const start = vi.fn(async () => "the text");
    loadAhead("text", "a.md", start);
    await turn();
    expect(start).toHaveBeenCalledTimes(1);
    expect(await takeAhead("text", "a.md", again)).toBe("the text");
    expect(takeAhead("text", "a.md", again)).toBeNull();
  });

  it("gives its load under way to whoever asks before it has arrived", async () => {
    let arrive: (text: string) => void = () => {};
    loadAhead("text", "a.md", () => new Promise<string>((r) => (arrive = r)));
    await turn();
    const taken = takeAhead("text", "a.md", again);
    arrive("the text");
    expect(await taken).toBe("the text");
  });

  it("is not started twice for the same thing while it is fresh", async () => {
    const start = vi.fn(async () => "the text");
    loadAhead("text", "a.md", start);
    loadAhead("text", "a.md", start);
    await turn();
    loadAhead("text", "a.md", start);
    await turn();
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("reads the card the pointer stopped on, not each one it crossed", async () => {
    const read: string[] = [];
    for (const id of ["a.md", "b.md", "c.md", "d.md", "e.md"]) loadAhead("text", id, async () => (read.push(id), id));
    await turn();
    await turn();
    // (The first may have had its turn before the others were asked for.)
    expect(read.length).toBeLessThanOrEqual(2);
    expect(read.at(-1)).toBe("e.md");
    expect(await takeAhead("text", "e.md", again)).toBe("e.md");
  });

  it("is only for the thing it was loaded for", async () => {
    loadAhead("text", "a.md", async () => "a's text");
    await turn();
    expect(takeAhead("text", "b.md", again)).toBeNull();
    expect(takeAhead("history", "a.md", again)).toBeNull();
    // Asking for another left a's where it was.
    expect(await takeAhead("text", "a.md", again)).toBe("a's text");
  });

  it("is not used once it is old", async () => {
    let now = 1000;
    vi.spyOn(performance, "now").mockImplementation(() => now);
    loadAhead("text", "a.md", async () => "the text");
    await turn();
    now += AHEAD_MS + 1;
    expect(takeAhead("text", "a.md", again)).toBeNull();
    // And the pointer resting there again reads it again.
    const start = vi.fn(async () => "newer text");
    loadAhead("text", "a.md", start);
    await turn();
    expect(await takeAhead("text", "a.md", again)).toBe("newer text");
  });

  it("is forgotten when told: all of a kind, or one thing's", async () => {
    loadAhead("text", "a.md", async () => "the text");
    await turn();
    forgetAhead("text", "b.md");
    expect(hasAhead("text", "a.md")).toBe(true);
    forgetAhead("text", "a.md");
    expect(takeAhead("text", "a.md", again)).toBeNull();
    loadAhead("text", "a.md", async () => "the text");
    await turn();
    forgetAhead("text");
    expect(takeAhead("text", "a.md", again)).toBeNull();
  });

  it("forgotten before its turn, reads nothing", async () => {
    const start = vi.fn(async () => "the text");
    loadAhead("text", "a.md", start);
    forgetAhead("text", "a.md");
    await turn();
    expect(start).not.toHaveBeenCalled();
  });

  it("never passes on a failure: the one who asks reads it afresh", async () => {
    // Failed before it was taken: forgotten.
    loadAhead("text", "a.md", () => Promise.reject(new Error("no such file")));
    await turn();
    expect(takeAhead("text", "a.md", again)).toBeNull();
    // Failed after it was taken: read again.
    let fail: (e: Error) => void = () => {};
    loadAhead("text", "b.md", () => new Promise<string>((_, no) => (fail = no)));
    await turn();
    const taken = takeAhead("text", "b.md", again);
    fail(new Error("no such file"));
    expect(await taken).toBe("read afresh");
  });
});
