// Check, in a real browser, the documents' fonts (src/doc-fonts.ts): each
// loads its files, and is drawn at a size whose small letters stand about
// as tall as Arimo's at 15px. Prints each font's x-height at its size and
// the size that would match Arimo, and with --shots DIR saves a picture
// of a document in each.
//
//   node scripts/doc-font-check.mjs [--no-build] [--engine webkit] [--shots DIR]
//
// Exits 1 if a font has no files or is more than 4% off. Not part of the
// tests: it needs a browser.

import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, GUIDE, appPage, someDocs, until } from "../perf/lib.mjs";
import { DOC_FONTS, docFontFamily } from "../src/doc-fonts.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const engine = args.includes("--engine") ? args[args.indexOf("--engine") + 1] : "chromium";
const shots = args.includes("--shots") ? args[args.indexOf("--shots") + 1] : null;
if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});
let failed = false;
try {
  const { page } = await appPage(browser, server.resolvedUrls.local[0], { docs: someDocs(3), open: GUIDE });
  await until(page, ".doc-card");
  const fonts = DOC_FONTS.map((f) => ({ id: f.id, name: f.name, size: f.size, family: docFontFamily(f.id) }));
  const rows = await page.evaluate(async (fonts) => {
    const x = (family, size) => {
      const c = document.createElement("canvas").getContext("2d");
      c.font = `${size}px "${family}"`;
      return c.measureText("x").actualBoundingBoxAscent;
    };
    const out = [];
    for (const f of fonts) {
      const faces = await Promise.all(["400", "700", "italic 400"].map((w) => document.fonts.load(`${w} 1em "${f.family}"`)));
      const x100 = x(f.family, 100);
      out.push({ ...f, files: faces.map((l) => l.length), x: (x100 * f.size) / 100, x100 });
    }
    return out;
  }, fonts);
  const target = rows.find((r) => r.id === "arimo").x;
  for (const r of rows) {
    const off = r.x / target - 1;
    const match = (target / r.x100) * 100;
    const bad = r.files.slice(0, 2).some((n) => !n) || Math.abs(off) > 0.04;
    if (bad) failed = true;
    console.log(`${bad ? "✗" : " "} ${r.name.padEnd(28)} ${String(r.size).padStart(4)}px  x-height ${r.x.toFixed(2)}px (${off >= 0 ? "+" : ""}${(off * 100).toFixed(1)}%)  matches at ${match.toFixed(2)}px  faces ${r.files.join("/")}`);
  }
  if (shots) {
    await page.locator(".doc-card").first().click();
    await until(page, ".ProseMirror");
    await page.waitForTimeout(800);
    for (const f of rows) {
      await page.evaluate(async (f) => {
        await Promise.all(["400", "700", "italic 400"].map((w) => document.fonts.load(`${w} 1em "${f.family}"`)));
        document.documentElement.dataset.docFont = f.id;
      }, f);
      await page.waitForTimeout(250);
      await page.screenshot({ path: `${shots}/${engine}-${f.id}.png` });
    }
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
process.exit(failed ? 1 : 0);
