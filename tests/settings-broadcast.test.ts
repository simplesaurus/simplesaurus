// @vitest-environment jsdom
// A settings write tells the open document only when something it draws
// changed (src/settings.ts `update`): a save that renames the file records
// the new id, and that mustn't make the document check and measure itself
// again in full.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { recordOpened, setSortBy, update } from "../src/settings";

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
