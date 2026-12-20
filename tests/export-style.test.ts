// @vitest-environment jsdom
// The export style a document keeps (src/export.ts, src/format/meta.ts),
// against the one last used on this computer, and styles that are gone.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onDocument } from "./on-screen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { openExportDialog, type ExportFormat } from "../src/export";

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
});

const open = (o: { last?: string; kept?: string | null; setStyle?: (p: string) => void; start?: ExportFormat }) => {
  localStorage.setItem("simplesaurus:export", JSON.stringify({ format: "html", ...(o.last ? { preset: o.last } : {}) }));
  onDocument();
  openExportDialog(
    { title: "T", paged: false, layout: "page", markdown: () => "# T\n", file: () => "# T\n", style: o.kept ?? null, ...(o.setStyle ? { setStyle: o.setStyle } : {}) },
    { style: "apa", setStyle: () => {} },
    o.start,
  );
  return { chosen: () => document.querySelector<HTMLElement>(".export-preset.chosen")?.dataset["preset"], pick: (id: string) => document.querySelector<HTMLButtonElement>(`.export-preset[data-preset="${id}"]`)!.click() };
};

describe("the style the Export window opens on", () => {
  it("is the document's own before the one last used", () => {
    expect(open({ last: "school", kept: "latex" }).chosen()).toBe("latex");
  });
  it("is the one last used when the document has none", () => {
    expect(open({ last: "school" }).chosen()).toBe("school");
  });
  it("is Simplesaurus when the one last used is gone (Academic, until 0.3.2)", () => {
    expect(open({ last: "academic" }).chosen()).toBe("simplesaurus");
  });
  it("is the one last used when the document names a style this version doesn't have", () => {
    expect(open({ last: "report", kept: "academic" }).chosen()).toBe("report");
  });
});

describe("picking a style", () => {
  it("keeps it in the document", () => {
    const setStyle = vi.fn();
    open({ setStyle }).pick("word");
    expect(setStyle).toHaveBeenCalledExactlyOnceWith("word");
  });
  it("works for someone who can't change the document, and is remembered here", () => {
    const w = open({});
    w.pick("word");
    expect(w.chosen()).toBe("word");
    expect(JSON.parse(localStorage.getItem("simplesaurus:export")!).preset).toBe("word");
  });
});

it("Ctrl+P's PDF comes before the format last used", () => {
  open({ start: "pdf" });
  expect(document.querySelector<HTMLInputElement>("input[name=format]:checked")!.value).toBe("pdf");
});
