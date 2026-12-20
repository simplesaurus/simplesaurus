// Check, in a real browser with the backend stood in for, that the skins
// (src/skins.ts) only paint: on each screen, every box is exactly where and
// as big as it is without the skin, in light and dark.
//
//   node scripts/skin-check.mjs [--no-build] [--engine webkit] [--shots DIR]
//
// --shots: also save a picture of each screen in each skin. Exits 1 with
// what moved. Not part of the tests: it needs a browser.

import { build, preview } from "vite";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ENGINES, GUIDE as LONG, appPage, someDocs, until } from "../perf/lib.mjs";
import { SKINS } from "../src/skins.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const get = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const engine = get("engine", "chromium");
const shots = get("shots", null);
if (shots) fs.mkdirSync(shots, { recursive: true });
if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});
/** A part of the guide: all of it takes WebKit a minute to settle. */
const GUIDE = LONG.slice(0, LONG.indexOf("\n## ", 12000));
const wrong = new Set();
let boxes = 0;

/** Every box as drawn in `skin` (null: none), and those that aren't where
 *  they were when last measured without one (`again`: compare that too). */
const measure = async (page, skin, again = false) => {
  await page.evaluate((skin) => (skin ? (document.documentElement.dataset.skin = skin) : delete document.documentElement.dataset.skin), skin);
  await page.waitForTimeout(250);
  return page.evaluate(([skin, again]) => {
    const now = new Map();
    for (const e of document.querySelectorAll("body *")) {
      const r = e.getBoundingClientRect();
      if (r.width || r.height) now.set(e, [r.x, r.y, r.width, r.height]);
    }
    if (!skin && !again) return (window.__plain = now), { count: now.size, moved: [] };
    const moved = [];
    for (const [e, r] of now) {
      const was = window.__plain.get(e);
      if (was && r.some((v, i) => Math.abs(v - was[i]) > 0.05)) moved.push(`${e.tagName.toLowerCase()}.${[...e.classList].join(".")} ${was.map((v) => v.toFixed(1))} → ${r.map((v) => v.toFixed(1))}`);
    }
    return { count: now.size, moved };
  }, [skin, again]);
};

try {
  for (const theme of ["light", "dark"]) {
    const { page } = await appPage(browser, server.resolvedUrls.local[0], { viewport: { width: 1300, height: 840 }, docs: someDocs(8), open: GUIDE, settings: { theme }, answers: { list_folders: ["2026", "Work"] } });
    const screen = async (name) => {
      await page.waitForTimeout(500);
      await page.mouse.move(2, 2);
      for (const s of SKINS.slice(1)) {
        // Without, with, and without again: a page that moved by itself
        // meanwhile (a document still being laid out) says nothing about
        // the skin, so it is measured again once it has settled.
        let moved = null;
        for (let i = 0; i < 12 && !moved; i++) {
          const { count } = await measure(page, null);
          const there = await measure(page, s.id);
          if ((await measure(page, null, true)).moved.length) await page.waitForTimeout(1000);
          else (moved = there.moved), (boxes += count);
        }
        if (!moved) wrong.add(`${s.name}, ${theme}, ${name}: never held still, so not compared`);
        for (const m of moved ?? []) wrong.add(`${s.name}, ${theme}, ${name}: ${m}`);
        if (shots) await measure(page, s.id);
        if (shots) await page.screenshot({ path: path.join(shots, `${s.id}-${theme}-${name.toLowerCase().replace(/\W+/g, "-")}.png`) });
      }
      await measure(page, null);
    };
    const press = (sel) => page.locator(sel).first().click();
    await until(page, ".home");
    await screen("Home");
    await press('.home [title="Settings"]');
    const sections = page.locator(".settings-dialog nav button");
    for (let i = 0; i < (await sections.count()); i++) {
      if (!(await sections.nth(i).isVisible())) continue;
      const name = (await sections.nth(i).textContent()).trim();
      await sections.nth(i).click();
      await screen(`Settings ${name}`);
    }
    await page.keyboard.press("Escape");
    await page.locator(".doc-card").first().click({ button: "right" });
    await screen("Menu");
    await page.keyboard.press("Escape");
    await press(".doc-card");
    await until(page, ".ProseMirror");
    await page.waitForTimeout(1500);
    await screen("Document");
    await press(".corner-right");
    await screen("Citations");
    await press('[title^="Export as"]');
    await screen("Export");
    await page.keyboard.press("Escape");
    await press(".ProseMirror p");
    await page.keyboard.press("Control+a");
    await screen("The whole document");
    await page.context().close();
  }
} finally {
  await browser.close();
  server.httpServer.close();
}
console.log(`${engine}: ${boxes} boxes, ${wrong.size} moved or resized`);
for (const w of [...wrong].slice(0, 40)) console.log(`  ${w}`);
if (wrong.size) process.exit(1);
