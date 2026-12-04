// @vitest-environment jsdom
// The live page view (a native browser view over the source panel) never
// appears after its panel has gone (src/source-panel.ts).
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: vi.fn() }));
import { invoke } from "@tauri-apps/api/core";
import { openSourcePanel } from "../src/source-panel";
import { openPanel } from "../src/side-panel";
import { putLayout, send } from "../src/layout-driver";
import { docId } from "../src/layout/kinds";
import { initialLayout } from "../src/layout/layout";

globalThis.ResizeObserver ??= class { observe() {} disconnect() {} } as unknown as typeof ResizeObserver;

describe("the live page view", () => {
  it("closes when its panel is replaced while the page is still opening", async () => {
    // A document is on screen: only a document has panels.
    putLayout(initialLayout({ kind: "all" }));
    send({ kind: "openDocument", doc: docId("notes.md"), place: "library" });
    document.body.innerHTML = '<div class="editor-page"><div class="editor-body"><div class="editor-center"></div></div></div>';
    let opened = () => {};
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      calls.push(cmd + (cmd === "live_hide" ? `(${(args as { close: boolean }).close})` : ""));
      if (cmd === "live_open") await new Promise<void>((r) => (opened = r));
      return null;
    });
    void openSourcePanel({ url: "https://example.org/a", title: "A" });
    await vi.waitFor(() => expect(calls).toContain("live_open"));
    // The citations list (any panel) opens on the right meanwhile.
    openPanel("right", document.createElement("aside"), { kind: "citations" });
    const before = calls.length;
    opened();
    await vi.waitFor(() => expect(calls.slice(before)).toContain("live_hide(true)"));
  });
});
