// @vitest-environment jsdom
// The text Check for AI writing reads (src/source-evaluator.ts): what was
// kept for the source, else the page; never the page of a private source.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { invoke } from "@tauri-apps/api/core";
import { sourceText } from "../src/source-evaluator";

describe("the text a source is checked from", () => {
  it("is never fetched from a private source's address, however short its saved text", async () => {
    const calls: string[] = [];
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      calls.push(cmd);
      if (cmd === "saved_source") return { text: "A short ticket.", private: true };
      return { url: "https://jira.example/T-1", content_type: "text/html", html: "<p>fetched</p>" };
    });
    await expect(sourceText("https://jira.example/T-1")).rejects.toThrow(/private/);
    expect(calls).toEqual(["saved_source"]);
  });

  it("is the page for a public source with nothing kept", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) => (cmd === "saved_source" ? null : { url: "https://example.org/a", content_type: "text/html", html: "<p>From the page.</p>" }));
    expect(await sourceText("https://example.org/a")).toContain("From the page.");
  });
});
