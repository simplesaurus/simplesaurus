// Shared by the speed checks (checks.mjs): the browsers, the backend
// stand-in, and the ways of timing what a person sees.

import { chromium, webkit } from "playwright-core";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

/** The long document the checks open: a copy of the guide as it was on
 *  2026-11-25 (15,000 words), kept as it is so that a longer guide doesn't
 *  read as slower code. */
export const GUIDE = fs.readFileSync(fileURLToPath(new URL("./long-doc.md", import.meta.url)), "utf8");

/** The guide `copies` times over (60,000 words at four), for what must not
 *  grow with a document's length. Each copy has footnote keys and a title
 *  of its own, so it is one document and not the same one repeated; and
 *  its headings have no numbers, since the guide's own (1 to 24) would be
 *  out of step in every copy and be put right at the first key, which is
 *  then timed as hundreds of headings renumbered and checked again. */
export const longDoc = (copies) =>
  Array.from({ length: copies }, (_, i) =>
    GUIDE.replace(/^(#{2,6}) \d+(\.\d+)*\.? /gm, "$1 ")
      .replace(/\[\^([^\]]+)\]/g, i ? `[^$1-c${i}]` : "[^$1]")
      .replace(/^# /m, i ? `# Copy ${i}: ` : "# "),
  ).join("\n\n");

/** A long document full of maths (`n` sections): each has a paragraph
 *  with three formulas in it (and a price, which isn't maths) and a block
 *  of displayed maths. */
export const mathsDoc = (n) =>
  `# Maths\n\n${Array.from({ length: n }, (_, i) => `## Part ${i + 1}\n\nThe area is $A_{${i}} = \\pi r^2$, the sum $\\sum_{k=1}^{${i + 2}} k = \\frac{n(n+1)}{2}$ and the bound $|x - ${i}| < \\varepsilon$ hold; it costs $5 and $10.\n\n$$\n\\int_0^{${i + 1}} e^{-x^2}\\,dx \\le \\sqrt{\\pi} \\quad \\begin{pmatrix} a & ${i} \\\\ c & d \\end{pmatrix}\n$$\n`).join("\n")}`;

/** The engines the app runs on: Chromium (WebView2 on Windows) and WebKit
 *  (macOS, and WebKitGTK on Linux). */
export const ENGINES = { chromium, webkit };

/** The backend commands a stood-in backend answers with an empty list.
 *  The home page reads each of them as a list while it starts, so one
 *  left out (answered `null`) stops it loading. One list for every script
 *  that stands in for the backend: add a new command here. */
export const EMPTY_LISTS = ["list_folders", "list_trash", "library_words", "ai_models", "kept_folders", "list_other_docs", "sync_locations", "runnable_agents", "addons_list"];

/** A page of the app with the backend stood in for: `docs` on the home
 *  page, `open` the text of any document opened, `settings` as saved.
 *  `cpu`: slow the processor this many times (Chromium only); `init`: a
 *  function to run in the page before its own code. */
export async function appPage(browser, url, { docs = [], open = "", settings = {}, cpu = 1, viewport = { width: 1300, height: 900 }, answers = {}, scale = 1, init = null } = {}) {
  const context = await browser.newContext({ viewport, deviceScaleFactor: scale });
  // A script of the check's own, run before the page's (`init`).
  if (init) await context.addInitScript(init);
  const errors = [];
  await context.addInitScript(
    ({ docs, open, settings, answers, emptyLists }) => {
      let cb = 0;
      const answer = (cmd, args) =>
        cmd in answers ? answers[cmd]
        : cmd === "list_docs" ? (args.templates ? [] : docs)
        : cmd === "read_doc" ? open
        : cmd === "get_settings" ? settings
        : cmd === "save_doc" ? { id: args.id, found: null }
        // The system's folders (the home page asks for the home folder).
        : cmd.startsWith("plugin:path|") ? "/home/you"
        : emptyLists.includes(cmd) ? []
        : null;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
        transformCallback: () => ++cb,
        invoke: async (cmd, args) => answer(cmd, args ?? {}),
      };
    },
    { docs, open, settings, answers, emptyLists: EMPTY_LISTS },
  );
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(e.message));
  if (cpu > 1 && browser.browserType().name() === "chromium") {
    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: cpu });
  }
  await page.goto(url);
  return { page, context, errors };
}

/** Documents for the home page, `n` of them, cut from the guide. */
export const someDocs = (n) =>
  Array.from({ length: n }, (_, i) => ({ id: `d${i}.md`, title: `Document ${i}`, preview: "", head: GUIDE.slice(i * 300, i * 300 + 3000), modified: 1.7e12 - i * 1e6, created: 1.7e12 }));

export const until = (page, sel, timeout = 60000) => page.waitForFunction((s) => !!document.querySelector(s), sel, { timeout, polling: 16 }).then((h) => h.dispose());

/** From the next press (pointerdown) to the end of the frame that first
 *  shows `sel` (ms). Start it, then press. */
export async function pressToDrawn(page, sel) {
  await page.evaluate((sel) => {
    window.__drawn = null;
    document.addEventListener(
      "pointerdown",
      (e) => {
        const t0 = e.timeStamp;
        const done = () => requestAnimationFrame(() => setTimeout(() => (window.__drawn = performance.now() - t0)));
        if (document.querySelector(sel)) return done();
        const mo = new MutationObserver(() => document.querySelector(sel) && (mo.disconnect(), done()));
        mo.observe(document.body, { subtree: true, childList: true, attributes: true });
      },
      { capture: true, once: true },
    );
  }, sel);
  return async () => {
    await page.waitForFunction(() => window.__drawn !== null, null, { timeout: 60000 });
    return page.evaluate(() => window.__drawn);
  };
}

/** Press the middle of `sel` with the mouse. */
export async function press(page, sel) {
  const b = await page.evaluate((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
  }, sel);
  await page.mouse.move(b.x, b.y);
  await page.mouse.down();
  await page.mouse.up();
}

/** Each key's time from the key going down to the end of the frame that
 *  shows it (ms), while typing `text` at a person's pace. */
export async function typingTimes(page, text) {
  await page.evaluate(() => {
    window.__keys = [];
    // From when the page gets the key (the event's own timeStamp is set
    // earlier than that for keys Playwright sends to Chromium).
    document.addEventListener("keydown", () => {
      const t0 = performance.now();
      requestAnimationFrame(() => setTimeout(() => window.__keys.push(performance.now() - t0)));
    }, true);
  });
  // At a fast person's pace (a key every 120 ms, about 100 words a
  // minute). Keys sent back to back make Chromium hold its frames until
  // they stop, which no one typing would see.
  for (const ch of text) {
    await page.keyboard.type(ch);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(500);
  return page.evaluate(() => window.__keys);
}

/** Each move's time from the page getting it to the end of the frame that
 *  shows it (ms), while the mouse drags from (x, y) down and across the
 *  text: a selection growing a line or so at a time. */
export async function dragTimes(page, { x, y, width }) {
  await page.evaluate(() => {
    window.__moves = [];
    document.addEventListener("mousemove", () => {
      const t0 = performance.now();
      requestAnimationFrame(() => setTimeout(() => window.__moves.push(performance.now() - t0)));
    }, true);
  });
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 40; i++) {
    await page.mouse.move(x + (width * i) / 40, y + i * 14);
    await page.waitForTimeout(30);
  }
  await page.mouse.up();
  await page.waitForTimeout(400);
  return page.evaluate(() => window.__moves);
}

/** The longest stretches the page couldn't answer (ms), while `during`
 *  runs: timed by a ticker that should run every 16 ms. */
export async function freezes(page, during) {
  await page.evaluate(() => {
    window.__gaps = [];
    let last = performance.now();
    window.__ticker = setInterval(() => {
      const now = performance.now();
      if (now - last > 50) window.__gaps.push(now - last);
      last = now;
    }, 16);
  });
  await during();
  return page.evaluate(() => (clearInterval(window.__ticker), window.__gaps.sort((a, b) => b - a)));
}

export const quantile = (xs, q) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(q * xs.length))] : NaN);
