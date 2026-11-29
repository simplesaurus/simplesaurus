// @vitest-environment jsdom
// Links in a document are opened outside the app only when they are web,
// mail or telephone addresses (src/open-external.ts).
import { describe, expect, it, vi } from "vitest";
const openUrl = vi.fn(async (_url: string) => {
  throw new Error("not allowed");
});
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl }));
import { mayOpen, openExternal } from "../src/open-external";

describe("opening a document's link", () => {
  it("takes web, mail and telephone addresses", () => {
    for (const ok of ["https://example.org/a?b=c", "http://example.org", "mailto:a@example.org", "tel:+6491234567"]) expect(mayOpen(ok), ok).toBe(true);
  });

  it("opens nothing else, in the app or in a new tab", async () => {
    const tab = vi.spyOn(window, "open").mockImplementation(() => null);
    for (const bad of ["javascript:alert(1)", "JavaScript:alert(1)", "file:///etc/passwd", "data:text/html,<script>1</script>", "tauri://localhost", "notes.md", ""]) {
      expect(mayOpen(bad), bad).toBe(false);
      await openExternal(bad);
    }
    expect(openUrl).not.toHaveBeenCalled();
    expect(tab).not.toHaveBeenCalled();
    // A web address the app's opener refuses (a guest's browser has none)
    // still opens in a new tab.
    await openExternal("https://example.org/");
    expect(tab).toHaveBeenCalledWith("https://example.org/", "_blank", "noopener");
  });
});
