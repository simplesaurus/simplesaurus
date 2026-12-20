// @vitest-environment jsdom
import fs from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { SKINS, SKIN_KEY, applySkin, skinId } from "../src/skins";
import { loadSettings, update } from "../src/settings";
import { contrast } from "../src/theme/colour";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

const root = document.documentElement;
const sheet = (id: string) => fs.readFileSync(`src/skins/${id}.css`, "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const others = SKINS.filter((s) => s.id !== "simplesaurus");

describe("skins", () => {
  it("only paint: no declaration that could move or resize anything", () => {
    const PAINT = /^(--[a-z0-9-]+|color|background|background-color|border-color|border-radius|box-shadow|outline|outline-color|outline-offset|text-decoration-color|opacity)$/;
    for (const s of others) {
      const declared = [...sheet(s.id).matchAll(/\{([^{}]*)\}/g)].flatMap((m) => m[1]!.split(";").map((d) => d.split(":")[0]!.trim()).filter(Boolean));
      expect(declared.length, s.id).toBeGreaterThan(0);
      expect(declared.filter((d) => !PAINT.test(d)), s.id).toEqual([]);
      // Nor through a token that is a size.
      expect(declared.filter((d) => /^--(font|frame$|text-width|crepe)/.test(d)), s.id).toEqual([]);
    }
  });

  it("are shipped, and touch nothing unless chosen", () => {
    const main = fs.readFileSync("src/main.ts", "utf8");
    for (const s of others) {
      expect(main).toContain(`./skins/${s.id}.css`);
      for (const [, selector] of sheet(s.id).matchAll(/([^{}]+)\{/g)) expect(selector!.trim().startsWith(`:root[data-skin="${s.id}"]`), selector).toBe(true);
    }
  });

  it("have every corner to square (border-radius: min(…, var(--corner)))", () => {
    const css = fs.readFileSync("src/style.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const plain = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].filter(([, sel, body]) => /border-radius: [1-9][0-9.]*px/.test(body!) && !/#app|body::before|dialog-overlay|scrollbar/.test(sel!)).map((m) => m[1]!.trim());
    expect(plain).toEqual([]);
  });

  it("are saved, restored, and kept for the next launch's first frame", async () => {
    for (const v of [undefined, "", "glass", 1]) expect(skinId(v)).toBe("simplesaurus");
    vi.mocked(invoke).mockImplementation(async (cmd) => (cmd === "get_settings" ? { skin: "workbench" } : null));
    await loadSettings();
    expect(root.dataset.skin).toBe("workbench");
    expect(localStorage.getItem(SKIN_KEY)).toBe("workbench");
    expect(fs.readFileSync("index.html", "utf8")).toContain(`"${SKIN_KEY}"`);
    await update({ skin: "simplesaurus" });
    expect(root.dataset.skin).toBeUndefined();
    expect(localStorage.getItem(SKIN_KEY)).toBeNull();
    expect(invoke).toHaveBeenCalledWith("save_settings", { settings: expect.objectContaining({ skin: "simplesaurus" }) });
    applySkin(root, "simplesaurus");
  });
});

describe("a skin's colours", () => {
  it("read on everything words sit on, in light and dark", () => {
    const tokens = (css: string, selector: string) => {
      const at = css.indexOf(`${selector} {`);
      return Object.fromEntries([...css.slice(at, css.indexOf("\n}", at)).matchAll(/(--[a-z0-9-]+):\s*(#[0-9a-f]{6})/g)].map((m) => [m[1]!, m[2]!]));
    };
    const base = fs.readFileSync("src/style.css", "utf8");
    for (const s of others) {
      const at = `:root[data-skin="${s.id}"]`;
      const light = { ...tokens(base, ":root"), ...tokens(sheet(s.id), at) };
      const dark = { ...light, ...tokens(base, ':root[data-theme="dark"]'), ...tokens(sheet(s.id), `${at}[data-theme="dark"]`) };
      for (const [name, c] of [["light", light], ["dark", dark]] as const) {
        for (const ground of ["--page", "--app-bg", "--canvas", "--band", "--surface", "--surface-2"]) for (const t of ["--text", "--muted", "--accent"]) expect(contrast(c[t]!, c[ground]!), `${s.id} ${name}: ${t} on ${ground}`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c["--on-accent"]!, c["--accent"]!), `${s.id} ${name}: --on-accent`).toBeGreaterThanOrEqual(4.5);
        expect(contrast(c["--accent"]!, c["--accent-soft"]!), `${s.id} ${name}: --accent on --accent-soft`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
