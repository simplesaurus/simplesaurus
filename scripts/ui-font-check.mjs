// Check, in a real browser with the backend stood in for, that the
// interface's other fonts (src/ui-fonts.ts) fit where Inter does: on each
// screen, beside Inter, no words are wider, nothing overflows or is cut
// off that wasn't, and no button, field or row changes height.
//
//   node scripts/ui-font-check.mjs [--no-build] [--engine webkit] [--all]
//
// --all lists everything found, not the first few. Exits 1 with what went
// wrong. Not part of the tests: it needs a browser.

import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, GUIDE, appPage, someDocs, until } from "../perf/lib.mjs";
import { UI_FONTS, uiFontFamily } from "../src/ui-fonts.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const engine = args.includes("--engine") ? args[args.indexOf("--engine") + 1] : "chromium";
if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});

/** Every piece of the interface's text and every box, as drawn now in `id`. */
const measure = async (page, id, family) => {
  await page.evaluate(
    async ([id, family]) => {
      const loaded = await Promise.all([400, 500, 600].map((w) => document.fonts.load(`${w} 1em "${family}"`)));
      if (loaded.some((l) => !l.length)) throw new Error(`${family} has no files`);
      document.documentElement.dataset.uiFont = id;
    },
    [id, family],
  );
  await page.waitForTimeout(120);
  return page.evaluate(() => {
    const boxes = [];
    const words = [];
    const ui = (e) => /^"?(Inter Variable|UI )/.test(getComputedStyle(e).fontFamily) && !e.closest(".ProseMirror, .thumb, .thumb-inner, svg");
    for (const e of document.querySelectorAll("#app *, body > *:not(#app) *")) {
      if (!(e instanceof HTMLElement) || !ui(e) || !e.getClientRects().length) continue;
      const r = e.getBoundingClientRect();
      const name = `${e.tagName.toLowerCase()}${[...e.classList].map((c) => `.${c}`).join("")} “${(e.textContent ?? "").trim().slice(0, 40)}”`;
      boxes.push({ e, name, x: r.x, height: r.height, over: e.clientWidth > 0 && getComputedStyle(e).display !== "inline" && e.scrollWidth > e.clientWidth + 1 });
      for (const n of e.childNodes) {
        // (Not a lone “…” or “+”: that is an icon, which may be any width that fits.)
        if (n.nodeType !== 3 || !/[\p{L}\p{N}]/u.test(n.data)) continue;
        const range = document.createRange();
        range.selectNodeContents(n);
        const lines = new Set([...range.getClientRects()].map((c) => Math.round(c.top))).size;
        words.push({ n, text: n.data.trim(), lines, width: range.getBoundingClientRect().width });
      }
    }
    const was = window.__inter;
    if (!was) {
      window.__inter = { boxes: new Map(boxes.map((b) => [b.e, b])), words: new Map(words.map((w) => [w.n, w])) };
      return { words: words.length, boxes: boxes.length };
    }
    const out = { wider: [], over: [], taller: [], rewrapped: [], moved: [], ratio: 0 };
    for (const w of words) {
      const i = was.words.get(w.n);
      if (!i) continue;
      if (w.lines !== i.lines) out.rewrapped.push(`“${w.text.slice(0, 60)}” ${i.lines} → ${w.lines} lines`);
      else if (w.lines === 1) out.ratio = Math.max(out.ratio, (w.width - 0.5) / i.width);
      if (w.lines === 1 && i.lines === 1 && w.width > i.width + 0.5) out.wider.push(`“${w.text.slice(0, 60)}” ${i.width.toFixed(1)} → ${w.width.toFixed(1)}`);
    }
    for (const b of boxes) {
      const i = was.boxes.get(b.e);
      if (!i) continue;
      // (Not the document's own area: what is in it is still being drawn as it
      // scrolls, and it came and went with Inter beside Inter too.)
      if (b.over && !i.over && !b.e.matches(".editor-root")) out.over.push(b.name);
      if (b.e.matches("button, input, select") && Math.abs(b.height - i.height) > 0.6) out.taller.push(`${b.name} ${i.height.toFixed(1)} → ${b.height.toFixed(1)}`);
      if (Math.abs(b.x - i.x) > 24) out.moved.push(`${b.name} ${i.x.toFixed(0)} → ${b.x.toFixed(0)}`);
    }
    return out;
  });
};

const total = new Map(UI_FONTS.map((f) => [f.id, { wider: new Set(), over: new Set(), taller: new Set(), rewrapped: new Set(), moved: new Set(), ratio: 0 }]));
let pieces = 0;
try {
  for (const width of [1300, 900]) {
    const { page } = await appPage(browser, server.resolvedUrls.local[0], { viewport: { width, height: 800 }, docs: someDocs(6), open: GUIDE, answers: { list_folders: ["2026", "Work"] } });
    const screen = async (what) => {
        const name = `${what} (${width}px)`;
      await page.waitForTimeout(400);
      await page.evaluate(() => delete window.__inter);
      const [inter, ...others] = UI_FONTS;
      const base = await measure(page, inter.id, uiFontFamily(inter.id));
      pieces += base.words;
      for (const f of others) {
        const r = await measure(page, f.id, uiFontFamily(f.id));
        const t = total.get(f.id);
        for (const k of ["wider", "over", "taller", "rewrapped", "moved"]) for (const x of r[k]) t[k].add(`${name}: ${x}`);
        t.ratio = Math.max(t.ratio, r.ratio);
      }
      await page.evaluate(() => (document.documentElement.dataset.uiFont = "inter"));
      console.log(`${name}: ${base.words} pieces of text, ${base.boxes} boxes`);
    };
    const press = (sel) => page.locator(sel).first().click();

    await until(page, ".home");
    await screen("Home");
    await press('.home [title="Settings"]');
    const sections = await page.locator(".settings-dialog nav button").count();
    for (let i = 0; i < sections; i++) {
      const b = page.locator(".settings-dialog nav button").nth(i);
      if (!(await b.isVisible().catch(() => false))) continue;
      const name = (await b.textContent()).trim();
      await b.click();
      await screen(`Settings, ${name}`);
    }
    await page.keyboard.press("Escape");
    await page.locator(".doc-card").first().click({ button: "right" });
    await screen("A card's menu");
    await page.keyboard.press("Escape");
    await page.locator(".doc-card").first().click();
    await until(page, ".ProseMirror");
    await page.waitForTimeout(1500);
    await screen("A document");
    await press(".corner-right");
    await screen("Citations");
    await press('[title="More"]');
    await screen("The More menu");
    await page.keyboard.press("Escape");
    await press('[title^="Export as"]');
    await screen("Export");
    await page.context().close();
  }
} finally {
  await browser.close();
  server.httpServer.close();
}

let wrong = 0;
console.log(`\n${engine}, ${pieces} pieces of text`);
for (const f of UI_FONTS.slice(1)) {
  const t = total.get(f.id);
  const bad = t.wider.size + t.over.size + t.taller.size;
  wrong += bad;
  // (Words may wrap elsewhere in a paragraph: said, not refused.)
  console.log(`${bad ? "FAIL" : "ok  "} ${f.name}: ${t.wider.size} wider, ${t.over.size} overflowing, ${t.taller.size} of another height; ${t.rewrapped.size} paragraphs with another number of lines, ${t.moved.size} boxes moved sideways over 24px; the largest scale that fits is ${(f.scale / t.ratio).toFixed(1)}%`);
  for (const k of ["wider", "over", "taller", "rewrapped", "moved"]) for (const x of [...t[k]].slice(0, args.includes("--all") ? Infinity : 6)) console.log(`       ${k}: ${x}`);
}
if (wrong) process.exit(1);
