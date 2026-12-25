// @vitest-environment jsdom
import fs from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { UI_FONTS, uiFont, type UiFont } from "../src/ui-fonts";
import { applyUiFont } from "../src/font-switch";
import { loadSettings, openSettings, update } from "../src/settings";
import { onDocument } from "./on-screen";
// @ts-expect-error: a script, without types
import { uiFontsCss } from "../scripts/ui-fonts.mjs";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const root = document.documentElement;
afterEach(async () => {
  Reflect.deleteProperty(document, "fonts");
  await update({ uiFont: "inter" });
  document.body.replaceChildren();
  vi.clearAllMocks();
});

describe("the interface's fonts", () => {
  it("has its stylesheet up to date with the list (node scripts/ui-fonts.mjs)", () => {
    expect(fs.readFileSync("src/ui-fonts.css", "utf8")).toBe(uiFontsCss());
  });

  it("ships each under the OFL, its licence with it, and reserved names only as their makers' own files", () => {
    for (const f of UI_FONTS as readonly UiFont[]) {
      const own = f.from && "file" in f.from ? `src/fonts/${f.from.file.split("/")[0]}` : null;
      const dir = own ?? `node_modules/@fontsource-variable/${f.from && "fontsource" in f.from ? f.from.fontsource : "inter"}`;
      const file = fs.readdirSync(dir).find((n) => /^licen[cs]e/i.test(n));
      const text = fs.readFileSync(`${dir}/${file}`, "utf8");
      expect(text, f.name).toContain("SIL OPEN FONT LICENSE Version 1.1");
      expect(/^Copyright.*Reserved Font Name/m.test(text), f.name).toBe(own !== null);
    }
  });

  it("takes anything else saved as Inter", () => {
    for (const v of [undefined, null, "", "Comic Sans", 3]) expect(uiFont(v)).toBe("inter");
    expect(uiFont("plex")).toBe("plex");
  });

  it("restores the saved font, and saves one chosen in Appearance", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "get_settings" ? { uiFont: "roboto" } : cmd === "library_path" ? "/library" : []));
    await loadSettings();
    expect(root.dataset.uiFont).toBe("roboto");
    onDocument();
    await openSettings("appearance");
    const title = [...document.querySelectorAll(".settings-pane .setting-title")].find((t) => t.textContent === "Interface font")!;
    const pick = document.querySelector<HTMLSelectElement>(`select[aria-labelledby="${title.id}"]`)!;
    expect(pick.value).toBe("roboto");
    expect(pick.options).toHaveLength(UI_FONTS.length);
    pick.value = "onest";
    pick.dispatchEvent(new Event("change"));
    await vi.waitFor(() => expect(root.dataset.uiFont).toBe("onest"));
    expect(invoke).toHaveBeenCalledWith("save_settings", { settings: expect.objectContaining({ uiFont: "onest" }) });
  });

  it("changes only once the files are in, and to the newest choice", async () => {
    await applyUiFont("inter");
    const waiting: [string, () => void][] = [];
    Object.defineProperty(document, "fonts", { configurable: true, value: { load: (f: string) => new Promise<void>((done) => waiting.push([f, done])) } });
    const arrive = (name: string) => waiting.filter(([f]) => f.includes(name)).forEach(([, done]) => done());
    const before = root.dataset.uiFont;
    const first = applyUiFont("plex");
    const second = applyUiFont("figtree");
    expect(root.dataset.uiFont).toBe(before);
    arrive("Figtree");
    expect(await second).toBe(true);
    arrive("Plex");
    expect(await first).toBe(false);
    expect(root.dataset.uiFont).toBe("figtree");
  });
});
