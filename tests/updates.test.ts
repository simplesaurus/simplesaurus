// @vitest-environment jsdom
// Checking for a newer version after launching (src/updates.ts).
import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));
import { invoke } from "@tauri-apps/api/core";
import { settings } from "../src/settings";
import { checkAfterLaunch } from "../src/updates";

const calls: string[] = [];
const answer = (enabled: boolean, found: { version: string; notes: string | null } | null) =>
  vi.mocked(invoke).mockImplementation(async (cmd: string) => {
    calls.push(cmd);
    if (cmd === "update_status") return { enabled, version: "0.1.0" };
    if (cmd === "update_check") return found;
    return null;
  });

describe("checking for updates after launching", () => {
  beforeEach(() => {
    calls.length = 0;
    localStorage.clear();
    document.body.replaceChildren();
    settings.autoUpdate = true;
  });

  it("shows a newer version, then waits a day before asking again", async () => {
    answer(true, { version: "0.2.0", notes: null });
    await checkAfterLaunch();
    expect(document.querySelector(".update-notice")?.textContent).toContain("Simplesaurus 0.2.0 is available.");
    calls.length = 0;
    await checkAfterLaunch();
    expect(calls).toEqual([]);
  });

  it("lists the first few of the new version's notes", async () => {
    answer(true, { version: "0.2.0", notes: "- One.\n- Two `x`.\n- Three.\n- Four.\n- Five." });
    await checkAfterLaunch();
    const items = [...document.querySelectorAll(".update-notes li")].map((li) => li.textContent);
    expect(items).toEqual(["One.", "Two x.", "Three.", "and 2 more"]);
  });

  it("never asks when it's switched off, or the copy has no update address", async () => {
    answer(true, { version: "0.2.0", notes: null });
    settings.autoUpdate = false;
    await checkAfterLaunch();
    expect(calls).toEqual([]);
    settings.autoUpdate = true;
    answer(false, null);
    await checkAfterLaunch();
    expect(calls).toEqual(["update_status"]);
    expect(document.querySelector(".update-notice")).toBeNull();
  });
});
