// @vitest-environment jsdom
// The citation modules import each other; none may need another to have
// finished loading first. (The editor's plugin list used to hold the
// citation preview at load, so the editor loaded only because app.ts
// happened to import references.ts before cite-preview.ts.)
import { expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

it("the citation plugins load whichever of their modules is asked for first", async () => {
  const preview = await import("../src/cite-preview");
  const refs = await import("../src/references");
  expect(preview.citePreview).toBeDefined();
  expect(refs.references.every((p) => p !== undefined)).toBe(true);
});
