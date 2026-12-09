// @vitest-environment jsdom
// The minimap is on to begin with from 0.3.0. Every setting is saved
// together, so a library from before has "minimap: false" in its file
// whether or not anyone chose that: it is turned on once, and a later
// choice to turn it off is kept.
import { beforeEach, describe, expect, it, vi } from "vitest";

let saved: Record<string, unknown> = {};
const writes: Record<string, unknown>[] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string, args?: { settings?: Record<string, unknown> }) => {
    if (cmd === "get_settings") return saved;
    if (cmd === "save_settings") {
      writes.push(args!.settings!);
      saved = { ...saved, ...args!.settings };
      return null;
    }
    if (cmd === "ai_supported") return false;
    return null;
  }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}), emit: vi.fn(async () => {}) }));
import { loadSettings, settings } from "../src/settings";

describe("the minimap in a library from before it was on to begin with", () => {
  beforeEach(() => void (writes.length = 0));

  it("is turned on once, and that is saved", async () => {
    saved = { minimap: false, grammar: false };
    await loadSettings();
    expect([settings.minimap, settings.grammar]).toEqual([true, false]);
    expect(writes).toEqual([{ minimap: true, minimapOnce: true }]);
  });

  it("stays off once it has been turned off after that", async () => {
    saved = { minimap: false, minimapOnce: true };
    await loadSettings();
    expect(settings.minimap).toBe(false);
    expect(writes).toEqual([]);
  });
});
