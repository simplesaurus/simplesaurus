// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { loadSettings, openSettings, settings, update } from "../src/settings";
import { applyUiScale, nativeBounds, uiScale } from "../src/ui-scale";
import { onDocument } from "./on-screen";

const { setZoom } = vi.hoisted(() => ({ setZoom: vi.fn(async (_factor: number) => {}) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setZoom }) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

beforeEach(() => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.mocked(invoke).mockImplementation(async (cmd) => cmd === "get_settings" ? { uiScale: 125 } : cmd === "library_path" ? "/library" : []);
});
afterEach(async () => {
  document.documentElement.classList.remove("guest");
  await update({ uiScale: 100 });
  document.body.replaceChildren();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe("application UI scale", () => {
  it("defaults old, malformed and out-of-range preferences to system size", () => {
    for (const value of [undefined, null, 0, -1, 124, 201, Infinity, "150"]) expect(uiScale(value)).toBe(100);
    expect(uiScale(200)).toBe(200);
  });

  it("restores the saved scale and saves a change from the labelled Appearance control", async () => {
    await loadSettings();
    expect(setZoom).toHaveBeenCalledWith(1.25);
    onDocument();
    await openSettings("appearance");
    const title = [...document.querySelectorAll(".settings-pane .setting-title")].find((t) => t.textContent === "UI scale")!;
    const pick = document.querySelector<HTMLSelectElement>(`select[aria-labelledby="${title.id}"]`)!;
    expect(document.getElementById(pick.getAttribute("aria-describedby")!)?.textContent).toContain("Document zoom");
    expect(pick.disabled).toBe(false);
    expect(pick.value).toBe("125");
    expect([...pick.options].map((o) => o.value)).toEqual(["75", "90", "100", "125", "150", "175", "200"]);
    pick.value = "150";
    pick.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(setZoom).toHaveBeenLastCalledWith(1.5));
    expect(invoke).toHaveBeenCalledWith("save_settings", { settings: expect.objectContaining({ uiScale: 150, fontScale: 1 }) });
    await update({ fontScale: 1 });
    expect(setZoom).toHaveBeenCalledTimes(2);
  });

  it("places native child views in logical window units at the last successful scale", async () => {
    const rect = new DOMRect(20, 10, 100, 200);
    await Promise.all([applyUiScale(150), applyUiScale(175)]);
    expect(nativeBounds(rect)).toEqual({ x: 35, y: 17.5, width: 175, height: 350 });
    setZoom.mockRejectedValueOnce(new Error("unavailable"));
    await expect(applyUiScale(200)).rejects.toThrow("unavailable");
    expect(nativeBounds(rect).width).toBe(175);
    await applyUiScale(100);
    expect(nativeBounds(rect).width).toBe(100);
  });

  it("leaves browser zoom alone in a guest with simulated IPC", async () => {
    document.documentElement.classList.add("guest");
    await loadSettings();
    expect(settings.uiScale).toBe(125);
    expect(setZoom).not.toHaveBeenCalled();
  });
});
