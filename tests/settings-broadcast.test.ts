// @vitest-environment jsdom
// A settings write tells the open document only when something it draws
// changed (src/settings.ts `update`): a save that renames the file records
// the new id, and that mustn't make the document check and measure itself
// again in full.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { recordOpened, setSortBy, unencrypted, update } from "../src/settings";

function heard() {
  const events: Event[] = [];
  window.addEventListener("simplesaurus:settings", (e) => events.push(e));
  return events;
}

describe("telling the open document about settings", () => {
  it("says nothing for what the document doesn't draw", async () => {
    const events = heard();
    await recordOpened("a.md", "b.md");
    await recordOpened("a.md");
    await setSortBy("opened");
    await update({ org: null, serverUrl: "https://s.example", serverKey: "k", historyRemote: "" });
    expect(events).toHaveLength(0);
  });

  it("tells it when something it draws changed", async () => {
    const events = heard();
    await update({ citationStyle: "mla" });
    expect(events).toHaveLength(1);
    // Along with something quiet, it still hears it.
    await update({ fontScale: 1.1, opened: {} });
    expect(events).toHaveLength(2);
  });
});

describe("an organisation server's address", () => {
  it("is called unencrypted when it is http:// and not this computer", () => {
    for (const plain of ["http://docs.example.nz", "http://192.168.1.20:8080", " http://server.local/ "]) expect(unencrypted(plain), plain).toBe(true);
    for (const fine of ["https://docs.example.nz", "http://localhost:8080", "http://127.0.0.1:8080", "", "docs.example.nz"]) expect(unencrypted(fine), fine).toBe(false);
  });
});
