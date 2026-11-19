// Images from this computer (src/local-images.ts): which links are local,
// and the description a file name gives.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
import { describeFile, isLocal } from "../src/local-images";

describe("local images", () => {
  it("are links to files beside the document", () => {
    for (const s of ["images/a.png", "./images/a.png", "../shared/b.jpg", "images/a%20b.png"]) expect(isLocal(s)).toBe(true);
    for (const s of ["https://example.com/a.png", "http://x/a.png", "data:image/png;base64,AA", "blob:abc", "//cdn/a.png", "#top", "", "file:///etc/a.png"]) expect(isLocal(s)).toBe(false);
  });

  it("are described by their file name until someone says better", () => {
    expect(describeFile("survey-results_final.png")).toBe("Survey results final");
    expect(describeFile("IMG_2041.JPG")).toBe("IMG 2041");
    expect(describeFile(".png")).toBe("Image");
  });
});
