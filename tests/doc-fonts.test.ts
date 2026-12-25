// @vitest-environment jsdom
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { DOC_FONTS, docFont, docFontFamily, type DocFont } from "../src/doc-fonts";
import { applyDocFont } from "../src/font-switch";
import { loadSettings, openSettings, update } from "../src/settings";
import { onDocument } from "./on-screen";
// @ts-expect-error: a script, without types
import { docFontsCss } from "../scripts/ui-fonts.mjs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const root = document.documentElement;
afterEach(async () => {
  Reflect.deleteProperty(document, "fonts");
  await update({ docFont: "arimo" });
  document.body.replaceChildren();
  vi.clearAllMocks();
});

/** The folder a font's licence is in. */
function licenceDir(f: DocFont): string {
  const from = f.from;
  if ("family" in from) return `node_modules/@fontsource-variable/${f.id === "source-serif" ? "source-serif-4" : f.id}`;
  if ("fontsource" in from) return `node_modules/@fontsource-variable/${from.fontsource}`;
  if ("static" in from) return `node_modules/@fontsource/${from.static}`;
  return `src/fonts/${("file" in from ? from.file : from.kept[0]!.file).split("/")[0]}`;
}

describe("the documents' fonts", () => {
  it("has its stylesheet up to date with the list (node scripts/ui-fonts.mjs)", () => {
    expect(fs.readFileSync("src/doc-fonts.css", "utf8")).toBe(docFontsCss());
  });

  it("gives each font files of its own, or names one main.ts loads", () => {
    const css = docFontsCss() as string;
    const main = fs.readFileSync("src/main.ts", "utf8");
    for (const f of DOC_FONTS as readonly DocFont[]) {
      const family = docFontFamily(f.id as never);
      if ("family" in f.from) expect(main, f.name).toMatch(new RegExp(`@fontsource-variable/${licenceDir(f).split("/").pop()}/wght.css`));
      else expect(css, f.name).toContain(`font-family: "${family}"`);
      expect(css).toContain(`:root[data-doc-font="${f.id}"] { --font-doc: "${family}"`);
    }
  });

  it("ships each with its licence", () => {
    for (const f of DOC_FONTS as readonly DocFont[]) {
      const dir = licenceDir(f);
      const file = fs.readdirSync(dir).find((n) => /licen[cs]e/i.test(n));
      expect(file, f.name).toBeDefined();
    }
  });

  it("takes the old Sans and Serif as Arimo and Source Serif 4, and anything else as Arimo", () => {
    expect(docFont("sans")).toBe("arimo");
    expect(docFont("serif")).toBe("source-serif");
    for (const v of [undefined, null, "", "Comic Sans", 3]) expect(docFont(v)).toBe("arimo");
    expect(docFont("tinos")).toBe("tinos");
  });

  it("restores the saved font, and saves one chosen in Appearance", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "get_settings" ? { docFont: "serif" } : cmd === "library_path" ? "/library" : []));
    await loadSettings();
    expect(root.dataset.docFont).toBe("source-serif");
    onDocument();
    await openSettings("appearance");
    const title = [...document.querySelectorAll(".settings-pane .setting-title")].find((t) => t.textContent === "Document font")!;
    const pick = document.querySelector<HTMLSelectElement>(`select[aria-labelledby="${title.id}"]`)!;
    expect(pick.value).toBe("source-serif");
    expect(pick.options).toHaveLength(DOC_FONTS.length);
    expect([...pick.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Sans serif", "Serif"]);
    const redrawn = vi.fn();
    window.addEventListener("simplesaurus:settings", redrawn);
    pick.value = "latin-modern";
    pick.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(root.dataset.docFont).toBe("latin-modern"));
    // Told again once the font is in, for the document to measure itself.
    await vi.waitFor(() => expect(redrawn).toHaveBeenCalledTimes(2));
    window.removeEventListener("simplesaurus:settings", redrawn);
    expect(invoke).toHaveBeenCalledWith("save_settings", { settings: expect.objectContaining({ docFont: "latin-modern" }) });
  });

  it("changes only once the files are in, and to the newest choice", async () => {
    await applyDocFont("arimo");
    const waiting: [string, () => void][] = [];
    Object.defineProperty(document, "fonts", { configurable: true, value: { load: (f: string) => new Promise<void>((done) => waiting.push([f, done])) } });
    const arrive = (name: string) => waiting.filter(([f]) => f.includes(name)).forEach(([, done]) => done());
    const before = root.dataset.docFont;
    const first = applyDocFont("tinos");
    const second = applyDocFont("plex");
    expect(root.dataset.docFont).toBe(before);
    arrive("Plex");
    expect(await second).toBe(true);
    arrive("Tinos");
    expect(await first).toBe(false);
    expect(root.dataset.docFont).toBe("plex");
  });
});
