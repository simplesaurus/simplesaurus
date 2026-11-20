// Exporting a document with images from this computer (src/export.ts).
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
import { embedImages, embedImagesInHtml, embeddedSize, localImages, sizeText } from "../src/export";

const md = '# R\n\n![A](images/a-1.png) and ![B](images/b-2.jpg "Title") and ![Web](https://x.org/c.png)\n\n![A again](images/a-1.png)\n';

describe("exporting local images", () => {
  it("finds each local image once, and only those", () => {
    expect(localImages(md)).toEqual(["images/a-1.png", "images/b-2.jpg"]);
  });

  it("writes their data in place of their links, keeping alt text and titles", () => {
    const out = embedImages(md, new Map([["images/a-1.png", "data:image/png;base64,AAA"], ["images/b-2.jpg", "data:image/jpeg;base64,BBB"]]));
    expect(out).toContain("![A](data:image/png;base64,AAA)");
    expect(out).toContain('![B](data:image/jpeg;base64,BBB "Title")');
    expect(out).toContain("![A again](data:image/png;base64,AAA)");
    expect(out).toContain("(https://x.org/c.png)");
  });

  it("puts their data in an HTML page's image tags", () => {
    const html = '<p><img src="images/a-1.png" alt="A"><img src="https://x.org/c.png"><img alt="S" src="images/my%20shot.png"></p>';
    const out = embedImagesInHtml(html, new Map([["images/a-1.png", "data:image/png;base64,AAA"], ["images/my shot.png", "data:image/png;base64,SSS"]]));
    expect(out).toBe('<p><img src="data:image/png;base64,AAA" alt="A"><img src="https://x.org/c.png"><img alt="S" src="data:image/png;base64,SSS"></p>');
  });

  it("says how much text embedding adds", () => {
    expect(embeddedSize(3_000_000, 2)).toBe(4_000_060);
    expect(sizeText(4_000_060)).toBe("4.0 MB");
    expect(sizeText(820_400)).toBe("820 KB");
    expect(sizeText(12)).toBe("1 KB");
  });
});
