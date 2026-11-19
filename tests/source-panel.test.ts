vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { describe, expect, it, vi } from "vitest";
import { rawArchiveUrl, refusesFrames, textToHtml } from "../src/source-panel";

describe("source panel", () => {
  it("asks the Wayback Machine for the page as it was, without its toolbar", () => {
    expect(rawArchiveUrl("https://web.archive.org/web/20240102030405/https://example.org/a")).toBe("https://web.archive.org/web/20240102030405id_/https://example.org/a");
    expect(rawArchiveUrl("https://web.archive.org/web/20240102030405id_/https://example.org/a")).toBe("https://web.archive.org/web/20240102030405id_/https://example.org/a");
  });

  it("shows readable text as headings, lists, paragraphs and images, escaped", () => {
    const html = textToHtml("# Title\n\nA <b>tag</b> & text\nnext line\n\n- one\n- two\n\n⟦image 1: A chart · https://example.org/c.png⟧");
    expect(html).toContain("<h2>Title</h2>");
    expect(html).toContain("<p>A &lt;b&gt;tag&lt;/b&gt; &amp; text<br>next line</p>");
    expect(html).toContain("<ul><li>one</li><li>two</li></ul>");
    expect(html).toContain('<img src="https://example.org/c.png" alt="A chart"');
  });

  it("knows the big sites that refuse to be shown in other pages", () => {
    for (const u of ["https://github.com/a/b", "https://gitlab.com/a", "https://git.example.com/repo/-/blob/x", "https://foo.atlassian.net/browse/DM-1", "https://docs.google.com/d/1", "https://www.linkedin.com/in/x"]) expect(refusesFrames(u), u).toBe(true);
    for (const u of ["https://example.org/caching", "https://en.wikipedia.org/wiki/Geophagia", "https://web.archive.org/web/2024id_/https://x.org", "not a url"]) expect(refusesFrames(u), u).toBe(false);
  });
});
