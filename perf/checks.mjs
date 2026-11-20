// The speed checks: what a person waits for, timed in each engine the app
// runs on, against budgets. See perf/README.md. Run: npm run perf
// (--no-build: use the last build; --only=<check>: one check).

import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, GUIDE, appPage, freezes, press, pressToDrawn, quantile, someDocs, typingTimes, until } from "./lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith("--only="))?.slice(7);

/** Where each check runs: the engines at full speed, and Chromium with the
 *  processor slowed four times, for a budget laptop. (Playwright's WebKit
 *  can't be slowed.) */
const SETUPS = [
  { name: "chromium", engine: "chromium", cpu: 1 },
  { name: "chromium, cpu ×4", engine: "chromium", cpu: 4 },
  { name: "webkit", engine: "webkit", cpu: 1 },
];

/** Budgets in ms (setup at full speed, slowed): generous, so a busy
 *  machine doesn't fail them by chance, and tight enough to catch a
 *  change that makes something wait on a whole document again. */
const CHECKS = {
  "launch: home page drawn": { budget: [1500, 4000], run: launch },
  "open a long document: text shown": { budget: [1500, 4000], run: (u, s) => openLong(u, s).then((r) => r.shown) },
  // Adding each piece of a long document costs its own drawing (Crepe's
  // components for code, lists and tables): a known cost, here so it
  // doesn't grow. WebKit draws them more slowly than Chromium.
  "open a long document: longest freeze": { budget: [{ chromium: 200, webkit: 350 }, 800], run: (u, s) => openLong(u, s).then((r) => r.freeze) },
  "typing, long document: key to screen (p90)": { budget: [{ chromium: 50, webkit: 80 }, 150], run: (u, s) => typing(u, s, "") },
  // (WebKit's slower checks after a pause in typing land on a key now and then.)
  "typing, long document, A4: key to screen (p90)": { budget: [{ chromium: 80, webkit: 120 }, 200], run: (u, s) => typing(u, s, "a4") },
  "Settings: press to screen": { budget: [80, 150], run: (u, s) => action(u, s, "button[title='Settings']", ".settings-dialog") },
  // A press waits for whatever the window is doing when it comes: after
  // launch, the editor's code loading (main.ts EDITOR_STEPS) and the card
  // pictures. The longest the window can't answer, in the 4 s after the
  // home page shows.
  "after launch: longest the window can't answer": { budget: [{ chromium: 100, webkit: 200 }, 400], run: stallsAfterLaunch },
  // A press may land while a piece is going in: as much as the longest
  // freeze allows (above), and no more.
  "Back while a document opens: press to screen": { budget: [{ chromium: 150, webkit: 400 }, 400], run: backWhileOpening },
  "memory: kept after 5 documents (MB)": { budget: [3, null], run: memory, chromiumOnly: true },
};

async function launch(url, s) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(40), cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  const t = await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now())))));
  await context.close();
  return { value: t, errors };
}

async function openLong(url, s) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(3), open: GUIDE, cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.waitForTimeout(1000);
  let shown = 0;
  const gaps = await freezes(page, async () => {
    const t0 = await page.evaluate(() => performance.now());
    await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
    await until(page, ".ProseMirror");
    shown = (await page.evaluate(() => performance.now())) - t0;
    await page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 60000 });
  });
  await context.close();
  return { shown: { value: shown, errors }, freeze: { value: gaps[0] ?? 0, errors } };
}

async function typing(url, s, layout) {
  const open = layout ? `${GUIDE}\n\n<!-- simplesaurus:layout ${layout} -->\n` : GUIDE;
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(3), open, cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
  await page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 60000 });
  // Once the first checks of the newly opened document (grammar's first
  // pass) are done: typing alone. Opening is the opening checks' business.
  await page.waitForTimeout(3000);
  // At the end of a paragraph in the middle.
  await page.evaluate(() => {
    const ps = [...document.querySelectorAll(".ProseMirror > p")].filter((p) => p.offsetParent);
    const p = ps[Math.floor(ps.length / 2)];
    p.scrollIntoView({ block: "center" });
    const r = document.createRange();
    r.selectNodeContents(p);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await page.waitForTimeout(500);
  const times = await typingTimes(page, " and the masking keeps every value realistic while hiding the original");
  await context.close();
  return { value: quantile(times, 0.9), errors };
}

/** Press `button` (after resting on it) `after` ms from the home page
 *  showing (default: once launching is over), until `shows` is drawn. */
async function action(url, s, button, shows, after = 2500 * s.cpu) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(12), cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.waitForTimeout(Math.max(0, after - 200));
  const b = await page.evaluate((sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, button);
  await page.mouse.move(b.x, b.y);
  await page.waitForTimeout(200); // resting on it, as a person would
  const drawn = await pressToDrawn(page, shows);
  await page.mouse.down();
  await page.mouse.up();
  const value = await drawn();
  await context.close();
  return { value, errors };
}

async function stallsAfterLaunch(url, s) {
  const { page, context, errors } = await appPage(s.browser, url, {
    docs: someDocs(30),
    cpu: s.cpu,
    // A ticker that should run every 16 ms: its gaps, once the home page shows.
    init: () => {
      window.__gaps = [];
      let last = performance.now();
      const tick = () => {
        const now = performance.now();
        if (now - last > 50 && document.querySelector(".home:not(.launch-frame)")) window.__gaps.push(now - last);
        last = now;
        setTimeout(tick, 16);
      };
      setTimeout(tick, 16);
    },
  });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.waitForTimeout(4000 * Math.min(s.cpu, 2));
  const value = await page.evaluate(() => Math.max(0, ...window.__gaps));
  await context.close();
  return { value, errors };
}

async function backWhileOpening(url, s) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(3), open: GUIDE, cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.waitForTimeout(1000);
  await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
  await until(page, ".ProseMirror");
  const drawn = await pressToDrawn(page, ".home:not(.parked):not(.launch-frame)");
  await press(page, "button[title='Back to documents']");
  const value = await drawn();
  await context.close();
  return { value, errors };
}

async function memory(url, s) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(12), open: GUIDE, cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  const cdp = await context.newCDPSession(page);
  const heap = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    await page.waitForTimeout(300);
    await cdp.send("HeapProfiler.collectGarbage");
    return (await cdp.send("Runtime.getHeapUsage")).usedSize / 1e6;
  };
  let first = 0;
  for (let i = 1; i <= 5; i++) {
    await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
    await page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 60000 });
    await page.waitForTimeout(1000);
    await page.evaluate(() => document.querySelector("button[title='Back to documents']").click());
    await until(page, ".home:not(.parked):not(.launch-frame)");
    await page.waitForTimeout(500);
    if (i === 1) first = await heap();
  }
  const value = (await heap()) - first;
  await context.close();
  return { value, errors };
}

// ------------------------------------------------------------------- run

if (!args.includes("--no-build")) {
  console.log("Building…");
  await build({ root, logLevel: "warn" });
}
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const url = server.resolvedUrls.local[0];
let failed = 0;
const rows = [];
for (const setup of SETUPS) {
  // Chromium as a real browser ("chromium" channel), not the headless
  // shell, which draws frames differently from a window.
  const browser = await ENGINES[setup.engine].launch(setup.engine === "chromium" ? { channel: "chromium" } : {});
  const s = { ...setup, browser };
  for (const [name, check] of Object.entries(CHECKS)) {
    if (only && !name.includes(only)) continue;
    if (check.chromiumOnly && setup.engine !== "chromium") continue;
    const set = check.budget[setup.cpu > 1 ? 1 : 0];
    const budget = set !== null && typeof set === "object" ? set[setup.engine] : set;
    if (budget === null) continue;
    let result;
    try {
      result = await check.run(url, s);
    } catch (e) {
      result = { value: NaN, errors: [String(e).split("\n")[0]] };
    }
    const ok = result.value <= budget && !result.errors.length;
    if (!ok) failed++;
    rows.push(`${ok ? "ok  " : "SLOW"}  ${setup.name.padEnd(18)} ${name.padEnd(48)} ${result.value.toFixed(1).padStart(8)}  (budget ${budget})${result.errors.length ? `  errors: ${result.errors.join("; ")}` : ""}`);
    console.log(rows[rows.length - 1]);
  }
  await browser.close();
}
await server.close();
console.log(failed ? `\n${failed} over budget.` : "\nAll within budget.");
process.exit(failed ? 1 : 0);
