// @vitest-environment jsdom
// The Export window (src/export.ts) has three panels: Format, Settings, Preview.
// Each format's own settings come first in Settings, so nobody has to scroll to
// find them; Pandoc or Quarto is a Markdown setting, not a format of its own.
import { afterEach, describe, expect, it, vi } from "vitest";
import { onDocument } from "./on-screen";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { openExportDialog, type ExportOptions } from "../src/export";

afterEach(() => {
  document.body.innerHTML = "";
  localStorage.clear();
});

const DIAGRAM = "# T\n\nIntro\n\n```text\n┌──┐\n│A │\n└──┘\n```\n";

/** Open the window; the Markdown says whether Pandoc figures were asked for. */
const open = (remembered?: Partial<ExportOptions> | Record<string, unknown>) => {
  if (remembered) localStorage.setItem("simplesaurus:export", JSON.stringify(remembered));
  const setStyle = vi.fn();
  const seen: ExportOptions[] = [];
  onDocument();
  openExportDialog(
    { title: "T", paged: false, layout: "page", markdown: (o) => (seen.push({ ...o }), o.pandoc ? `${DIAGRAM}\nPANDOC\n` : DIAGRAM), file: () => DIAGRAM },
    { style: "apa", setStyle: setStyle },
  );
  const q = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
  const choose = (format: string) => {
    const r = q<HTMLInputElement>(`input[name=format][value=${format}]`);
    r.checked = true;
    r.dispatchEvent(new Event("change"));
  };
  /** The settings shown, in order, by their element's export-* class. */
  const shown = () =>
    [...q(".export-settings").children]
      .filter((el) => !(el as HTMLElement).hidden && !el.classList.contains("export-heading"))
      .map((el) => [...el.classList].find((c) => c.startsWith("export-"))!);
  return { q, choose, shown, seen, setStyle };
};

describe("the Export window's panels", () => {
  it("uses the global citation style over a remembered export style and updates it with the preview", () => {
    const { q, seen, setStyle } = open({ style: "harvard" });
    const select = q<HTMLSelectElement>(".export-style-select");
    expect(select.value).toBe("apa");
    select.value = "ieee";
    select.dispatchEvent(new Event("change"));
    expect(setStyle).toHaveBeenCalledWith("ieee");
    expect(seen.at(-1)?.style).toBe("ieee");
    expect(JSON.parse(localStorage.getItem("simplesaurus:export")!)).not.toHaveProperty("style");
  });

  it("are Format, Settings and Preview, in that order", () => {
    const { q } = open();
    const panels = [...q(".export-body").children].map((el) => el.className);
    expect(panels).toEqual(["export-options export-formats", "export-options export-settings", "export-preview-wrap"]);
  });

  it("put Markdown's own settings first, above the shared ones", () => {
    const { shown } = open();
    expect(shown()[0]).toBe("export-md");
    expect(shown().indexOf("export-md")).toBeLessThan(shown().indexOf("export-style"));
  });

  it("put HTML's style first, and hide Markdown's settings", () => {
    const { choose, shown } = open();
    choose("html");
    expect(shown()).not.toContain("export-md");
    expect(shown()[0]).toBe("export-presets");
  });

  it("say there is nothing to set for Simplesaurus Markdown", () => {
    const { choose, shown } = open();
    choose("simplesaurus");
    expect(shown()).toEqual(["export-nothing"]);
  });
});

describe("Pandoc or Quarto figures", () => {
  it("is a Markdown setting, not a format", () => {
    const { q } = open();
    expect(document.querySelector("input[name=format][value=pandoc]")).toBeNull();
    expect(q(".export-md").contains(q(".export-pandoc-input"))).toBe(true);
    expect(q(".export-md").contains(q(".export-plain-input"))).toBe(true);
  });

  it("changes the exported Markdown when turned on", () => {
    const { q, seen } = open();
    expect(q(".export-preview").textContent).not.toContain("PANDOC");
    const box = q<HTMLInputElement>(".export-pandoc-input");
    box.checked = true;
    box.dispatchEvent(new Event("change"));
    expect(seen.at(-1)!.pandoc).toBe(true);
    expect(q(".export-preview").textContent).toContain("PANDOC");
  });

  it("leaves HTML and PDF alone when it was turned on for Markdown", () => {
    const { choose, seen } = open({ format: "markdown", pandoc: true });
    expect(seen.at(-1)!.pandoc).toBe(true);
    choose("html");
    expect(seen.at(-1)!.pandoc).toBe(false);
    choose("pdf");
    expect(seen.at(-1)!.pandoc).toBe(false);
  });

  it("carries over a Pandoc or Quarto choice remembered from when it was a format", () => {
    const { q } = open({ format: "pandoc" });
    expect(q<HTMLInputElement>("input[name=format][value=markdown]").checked).toBe(true);
    expect(q<HTMLInputElement>(".export-pandoc-input").checked).toBe(true);
    expect(q(".export-preview").textContent).toContain("PANDOC");
  });
});

describe("For: Markdown's target", () => {
  const pick = (q: <T extends HTMLElement>(sel: string) => T, t: string) => {
    const sel = q<HTMLSelectElement>(".export-target-select");
    sel.value = t;
    sel.dispatchEvent(new Event("change"));
  };

  it("sets the target's settings, and the preview follows", () => {
    const { q } = open();
    expect(q(".export-preview").textContent).toContain("┌──┐");
    pick(q, "discord");
    expect(q<HTMLInputElement>(".export-plain-input").checked).toBe(true);
    expect(q(".export-preview").textContent).toContain(".--.");
    expect(q(".export-target-hint").textContent).toContain("2,000 characters");
  });

  it("shows only the settings that would change this document", () => {
    const { q } = open();
    expect(q(".export-plain").hidden).toBe(false);
    expect(q(".export-tables").hidden).toBe(true);
    expect(q(".export-maths").hidden).toBe(true);
  });

  it("keeps Obsidian chosen, though its settings are Standard Markdown's", () => {
    const { q } = open();
    pick(q, "obsidian");
    expect(q<HTMLSelectElement>(".export-target-select").value).toBe("obsidian");
  });

  it("says the settings are your own once one is changed", () => {
    const { q } = open();
    pick(q, "confluence");
    const box = q<HTMLInputElement>(".export-plain-input");
    box.checked = false;
    box.dispatchEvent(new Event("change"));
    expect(q<HTMLSelectElement>(".export-target-select").value).toBe("custom");
  });
});
