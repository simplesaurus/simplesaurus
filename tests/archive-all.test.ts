// Archive all sources (src/archive-all.ts): which addresses go, and that
// only plainly public ones do.
import { describe, expect, it, vi } from "vitest";

const verdicts: Record<string, { verdict: string; reason: string }> = {};
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args: { url: string }) => {
    if (cmd !== "check_public") throw new Error(`unexpected ${cmd}`);
    const v = verdicts[args.url];
    if (!v) throw new Error("no connection");
    return v;
  }),
}));

import { archivable, checkAll } from "../src/archive-all";

describe("archive all sources", () => {
  it("takes each web source once, leaving out copies and sources that have one", () => {
    const copies = new Map([["https://b.example/page", "https://web.archive.org/web/20261116093000/https://b.example/page"]]);
    const urls = ["https://a.example/x", null, "https://b.example/page", "https://a.example/x", "https://web.archive.org/web/2026/https://c.example", "file:///home/me/notes.pdf", "doi:10.1/x", undefined, "http://d.example"];
    expect(archivable(urls, (u) => copies.get(u) ?? null)).toEqual(["https://a.example/x", "http://d.example"]);
  });

  it("archives only plainly public pages: one that may be private, is blocked, or couldn't be checked is left out and named", async () => {
    Object.assign(verdicts, {
      "https://a.example/x": { verdict: "ok", reason: "A public page." },
      "https://docs.example/share/abc": { verdict: "confirm", reason: "A share link." },
      "http://intranet/wiki": { verdict: "blocked", reason: "A private address." },
    });
    const steps: number[] = [];
    const c = await checkAll(["https://a.example/x", "https://docs.example/share/abc", "http://intranet/wiki", "https://down.example"], (n) => steps.push(n), () => false);
    expect(c.ok).toEqual(["https://a.example/x"]);
    expect(c.left).toEqual([
      { url: "https://docs.example/share/abc", reason: "A share link." },
      { url: "http://intranet/wiki", reason: "A private address." },
      { url: "https://down.example", reason: "no connection" },
    ]);
    expect(steps).toEqual([1, 2, 3, 4]);
    // Stopped: nothing more is checked, so nothing more can go.
    let asked = 0;
    const stopped = await checkAll(["https://a.example/x", "https://a.example/x"], () => asked++, () => asked > 0);
    expect(stopped.ok).toEqual(["https://a.example/x"]);
  });
});
