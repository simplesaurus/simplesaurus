// The speed checks: what a person waits for, timed in each engine the app
// runs on, against budgets. See perf/README.md. Run: npm run perf
// (--no-build: use the last build; --only=<check>: one check).

import assert from "node:assert/strict";
import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, GUIDE, appPage, dragTimes, freezes, longDoc, mathsDoc, press, pressToDrawn, quantile, someDocs, typingTimes, until } from "./lib.mjs";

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
  // Until it's all in, the document can't be typed in (what was typed
  // would be lost) and its status says "Opening…": how long that lasts.
  "open a long document: can type": { budget: [{ chromium: 1800, webkit: 3500 }, 5000], run: (u, s) => openLong(u, s).then((r) => r.canType) },
  // A document with 360 formulas and 120 blocks of maths: KaTeX loads
  // (only for such a document) and draws what's on screen; the rest is
  // drawn a few at a time after, as the freeze below counts.
  "open a document with maths: maths on screen drawn": { budget: [1500, 4000], run: (u, s) => openMaths(u, s).then((r) => r.drawn) },
  // (WebKit: 700, not the long document's 350. On a rested computer it
  // measures 330 to 460, and 540 to 670 with other work going on, and did
  // on the commit that first set 350, so that
  // budget failed every run without anything having changed.)
  "open a document with maths: longest freeze": { budget: [{ chromium: 200, webkit: 700 }, 800], run: (u, s) => openMaths(u, s).then((r) => r.freeze) },
  "typing, long document: key to screen (p90)": { budget: [{ chromium: 50, webkit: 80 }, 150], run: (u, s) => typing(u, s, "") },
  // (WebKit's slower checks after a pause in typing land on a key now and then.)
  "typing, long document, A4: key to screen (p90)": { budget: [{ chromium: 80, webkit: 120 }, 200], run: (u, s) => typing(u, s, "a4") },
  // The minimap redraws only once typing pauses (minimap.ts): typing costs
  // what it does with it off.
  "typing, long document, minimap on: key to screen (p90)": { budget: [{ chromium: 50, webkit: 80 }, 150], run: (u, s) => typing(u, s, "", { minimap: true }) },
  // A document four times as long (60,000 words). A key should cost what
  // it does in a short one: the letter in the next frame, whatever the
  // length. It doesn't quite yet (the ideas document "a key press shows
  // at once" in the library has the plan): a key was 47 ms here on
  // 2026-12-07 and 20 ms on 2026-12-08, against 17 ms in the long
  // document, and the budgets are about twice where it now stands.
  "typing, 60,000 words: key to screen (p90)": { budget: [{ chromium: 45, webkit: 65 }, 130], run: (u, s) => typing(u, s, "", {}, 4) },
  // Work that waits for a pause in typing (the grammar check's underlines,
  // the text made for saving) holds the window when it runs, and a key
  // pressed then waits for it: the longest it could wait.
  "typing, 60,000 words: longest wait after a pause": { budget: [{ chromium: 150, webkit: 150 }, 400], run: afterPause },
  "selecting by dragging, 60,000 words: move to screen (p90)": { budget: [{ chromium: 40, webkit: 90 }, 150], run: dragging },
  // The app's own code for a key, in the 60,000-word document against the
  // long one: 1 when a key's work is the size of what was typed in, 4 when
  // it is the size of the document. (Chromium's count of script time; at
  // full speed only, since slowing changes both alike.)
  "code run for a key: 60,000 words against 15,000 (times)": { budget: [3.5, null], run: codePerKey, chromiumOnly: true },
  // Ten times as long (150,000 words). Whatever our code does, the
  // browser's own work for a key grows with the page, so blocks far from
  // the screen aren't drawn (culling.ts): a key took 143 ms here, all
  // drawn, and 34 ms with a few dozen.
  "typing, 150,000 words: key to screen (p90)": { budget: [{ chromium: 80, webkit: 130 }, 260], run: (u, s) => typing(u, s, "", {}, 10) },
  // That it is on, and how much it leaves: of the 60,000-word document's
  // 700 blocks, those near the screen.
  "blocks drawn, 60,000 words, of 700 (count)": { budget: [80, 80], run: (u, s) => culled(u, s, "drawn") },
  // And that the page is as tall as with everything drawn (the space of
  // the blocks not drawn is kept from their sizes as last measured).
  // Chromium only: in WebKit a diagram is 10 to 30 px taller once it has
  // been on screen, culling or no, so there is no one height to compare.
  "page height with far blocks not drawn: out by (px)": { budget: [4, 4], run: (u, s) => culled(u, s, "height"), chromiumOnly: true },
  // And that the page holds still while text is selected. (A selection
  // adds and takes away a child of the editor, which the rules that hide
  // blocks count; put right in the wrong order, the page moved by a
  // block's height at every selection.)
  "page moved by selecting text, far blocks not drawn (px)": { budget: [1, 1], run: (u, s) => culled(u, s, "still") },
  // And that a selection of the whole document shows where the screen is:
  // 0 if it does, 1 if not. (The highlight is drawn by selection-ink.ts,
  // which looked for the selected text from the top of the document and
  // gave up after 4,000 pieces of it.)
  "select all in the middle of 60,000 words: no highlight on screen (0 or 1)": { budget: [0, 0], run: (u, s) => culled(u, s, "ink") },
  // Ctrl+A opens a window (whole-document.ts) where it used to select
  // everything, which took 1.6 s here in Chromium and 0.3 s in WebKit. Also
  // that the window works: Ctrl+C copies, Delete empties the document, and
  // one Ctrl+Z brings it back.
  "Ctrl+A, 60,000 words: key to menu on screen": { budget: [{ chromium: 80, webkit: 120 }, 250], run: wholeDocument },
  "wide sourced flowchart: bottom row on cold open": { budget: [0, 0], run: wideFlowchart },
  "editor input: empty lines and selected whitespace": { budget: [0, 0], run: blankSelection },
  "editor input: Settings keeps the keyboard": { budget: [0, 0], run: settingsKeyboard },
  // A press waits for whatever the window is doing when it comes: after
  // launch, the editor's code loading (main.ts EDITOR_STEPS) and the card
  // pictures. The longest the window can't answer, in the 4 s after the
  // home page shows. (Measured 88 to 106 ms in Chromium, 175 ms slowed four
  // times; in one file the code took 115 ms and 450 ms.)
  "after launch: longest the window can't answer": { budget: [{ chromium: 130, webkit: 200 }, 400], run: stallsAfterLaunch },
  "Settings: press to screen": { budget: [80, 150], run: (u, s) => action(u, s, "button[title='Settings']", ".settings-dialog") },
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
  let canType = 0;
  const gaps = await freezes(page, async () => {
    const t0 = await page.evaluate(() => performance.now());
    await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
    await until(page, ".ProseMirror");
    shown = (await page.evaluate(() => performance.now())) - t0;
    await page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 60000, polling: 16 });
    canType = (await page.evaluate(() => performance.now())) - t0;
  });
  await context.close();
  return { shown: { value: shown, errors }, freeze: { value: gaps[0] ?? 0, errors }, canType: { value: canType, errors } };
}

const MATHS = mathsDoc(120);
const mathsRuns = new Map();
/** Opening the maths document, once per setup for both of its checks. */
function openMaths(url, s) {
  if (!mathsRuns.has(s)) mathsRuns.set(s, openMathsNow(url, s));
  return mathsRuns.get(s);
}
async function openMathsNow(url, s) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(3), open: MATHS, cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.waitForTimeout(1000);
  let drawn = 0;
  const gaps = await freezes(page, async () => {
    const t0 = await page.evaluate(() => performance.now());
    await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
    // Every formula on screen drawn by KaTeX (and there are some).
    await page.waitForFunction(
      () => {
        const shown = [...document.querySelectorAll(".ProseMirror .math-render, .ProseMirror .math-block-render")].filter((e) => {
          const r = e.getBoundingClientRect();
          return r.bottom > 0 && r.top < innerHeight;
        });
        return shown.length > 5 && shown.every((e) => e.querySelector(".katex"));
      },
      null,
      { timeout: 60000, polling: 16 },
    );
    drawn = (await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => setTimeout(() => r(performance.now())))))) - t0;
    // The rest drawn too, for the freezes while that happens.
    await page.waitForFunction(() => document.querySelectorAll(".ProseMirror .math-render .katex").length >= 360 && document.querySelectorAll(".ProseMirror .math-block-render .katex").length >= 120, null, { timeout: 60000, polling: 16 });
  });
  await context.close();
  return { drawn: { value: drawn, errors }, freeze: { value: gaps[0] ?? 0, errors } };
}

/** A document open with the cursor at the end of a paragraph in its
 *  middle, and its first checks done. `copies`: how many times the guide. */
async function openToType(url, s, layout = "", settings = {}, copies = 1) {
  const text = copies > 1 ? longDoc(copies) : GUIDE;
  const open = layout ? `${text}\n\n<!-- simplesaurus:layout ${layout} -->\n` : text;
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(3), open, settings, cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
  await page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 60000 * copies * s.cpu });
  // Once the first checks of the newly opened document (grammar's first
  // pass) are done: typing alone. Opening is the opening checks' business.
  await page.waitForTimeout(3000 * copies);
  if (settings.minimap) await until(page, ".minimap:not([hidden])");
  // At the end of a paragraph in the middle. (Scrolled there first: in a
  // very long document the blocks far from the screen aren't drawn, so
  // they can't be picked from where it opened.)
  await page.evaluate(() => {
    const root = document.querySelector(".editor-root");
    root.scrollTop = (root.scrollHeight - root.clientHeight) / 2;
  });
  await page.waitForTimeout(300);
  await page.evaluate(() => {
    const ps = [...document.querySelectorAll(".ProseMirror > p")].filter((p) => p.offsetParent);
    const mid = innerHeight / 2;
    const near = (p) => Math.abs(p.getBoundingClientRect().top - mid);
    const p = ps.reduce((a, b) => (near(b) < near(a) ? b : a));
    p.scrollIntoView({ block: "center" });
    const r = document.createRange();
    r.selectNodeContents(p);
    r.collapse(false);
    getSelection().removeAllRanges();
    getSelection().addRange(r);
  });
  await page.waitForTimeout(500);
  return { page, context, errors };
}

const SENTENCE = " and the masking keeps every value realistic while hiding the original";

async function typing(url, s, layout, settings = {}, copies = 1) {
  const { page, context, errors } = await openToType(url, s, layout, settings, copies);
  const times = await typingTimes(page, SENTENCE);
  await context.close();
  return { value: quantile(times, 0.9), errors };
}

/** A few words typed, then a pause long enough for everything that waits
 *  for one (grammar: half a second; saving: 0.7 s): the longest the window
 *  couldn't answer from the last key on. */
async function afterPause(url, s) {
  const { page, context, errors } = await openToType(url, s, "", {}, 4);
  await page.keyboard.type(" and the masking", { delay: 120 });
  const gaps = await freezes(page, () => page.waitForTimeout(2500 * s.cpu));
  await context.close();
  return { value: gaps[0] ?? 0, errors };
}

/** The 60,000-word document with the blocks far from the screen not
 *  drawn: how many are ("drawn"), or how far the page's height is from its
 *  height with all of them drawn ("height"). */
async function culled(url, s, what) {
  const { page, context, errors } = await openToType(url, s, "", {}, 4);
  const now = () =>
    page.evaluate(() => {
      const blocks = [...document.querySelector(".ProseMirror").children].filter((e) => !e.matches(".ProseMirror-widget,.prosemirror-virtual-cursor"));
      return { drawn: blocks.filter((e) => e.offsetParent).length, height: document.querySelector(".editor-root").scrollHeight };
    });
  const some = await now();
  let value = some.drawn;
  if (what === "height") {
    // Turned off, everything is drawn again the next time the window is chosen: at a scroll.
    await page.evaluate(() => {
      localStorage.setItem("simplesaurus-culling", "off");
      document.querySelector(".editor-root").scrollTop += 3000;
    });
    await page.waitForTimeout(1000 * s.cpu);
    const all = await now();
    if (all.drawn <= some.drawn) errors.push(`culling did not turn off: ${all.drawn} blocks drawn, ${some.drawn} before`);
    value = Math.abs(all.height - some.height);
  }
  if (what === "ink") {
    // Twice: the first opens the Copy everything / Delete everything window
    // (whole-document.ts), the second selects everything.
    await page.keyboard.press("Control+a");
    await page.keyboard.press("Control+a");
    await page.waitForTimeout(500 * s.cpu);
    const onScreen = await page.evaluate(() => [...document.querySelectorAll(".selection-stroke")].filter((e) => { const r = e.getBoundingClientRect(); return r.bottom > 0 && r.top < innerHeight; }).length);
    value = onScreen > 0 ? 0 : 1;
  }
  if (what === "still") {
    // A paragraph on screen: where it sits, as text in it is selected by
    // dragging, by double-click, with Shift and the arrows, and let go.
    const at = await page.evaluate(() => {
      const p = [...document.querySelectorAll(".ProseMirror > p")].find((p) => p.offsetParent && p.textContent.length > 60 && p.getBoundingClientRect().top > 120);
      window.__held = p;
      const r = p.getBoundingClientRect();
      return { x: r.left + 30, y: r.top + 10 };
    });
    const top = () => page.evaluate(() => window.__held.getBoundingClientRect().top);
    const start = await top();
    value = 0;
    const look = async () => {
      await page.waitForTimeout(250 * s.cpu);
      value = Math.max(value, Math.abs((await top()) - start));
    };
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(at.x + i * 25, at.y + i * 4);
    await page.mouse.up();
    await look();
    await page.mouse.dblclick(at.x + 80, at.y);
    await look();
    await page.mouse.click(at.x, at.y);
    await look();
    await page.keyboard.down("Shift");
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
    await page.keyboard.up("Shift");
    await look();
    await page.mouse.click(at.x, at.y);
    await look();
  }
  await context.close();
  return { value, errors };
}

async function wideFlowchart(url, s) {
  const art = `                                                    ┌─────────┐
                                                    │ Request │
                                                    └────┬────┘
             ┌───────────────────────────┬───────────────┴──────────────┬────────────────────────────┐
             ▼                           ▼                              ▼                            ▼
┌────────────────────────┐ ┌───────────────────────────┐ ┌─────────────────────────────┐ ┌───────────────────────┐
│ Read current inventory │ │ Validate shipping address │ │ Calculate delivery estimate │ │ Check payment details │
└────────────────────────┘ └───────────────────────────┘ └─────────────────────────────┘ └───────────────────────┘`;
  const open = ["```flow", art, "── source ──", "Request -> Read current inventory", "Request -> Validate shipping address", "Request -> Calculate delivery estimate", "Request -> Check payment details", "```"].join("\n");
  const { page, context, errors } = await appPage(s.browser, url, {
    docs: someDocs(1), open, cpu: s.cpu, viewport: { width: 800, height: 720 },
  });
  try {
    await page.locator(".home:not(.launch-frame) .doc-card:not(.guide-card)").click();
    const pre = page.locator(".ProseMirror pre.diagram-sourced-art");
    await pre.waitFor({ state: "visible" });
    assert.equal(await page.locator(".ProseMirror .addon-diagram").count(), 0, "A built-in flowchart must not show a disabled add-on toolbar");
    const row = await pre.evaluate((el) => {
      const text = el.firstChild;
      const cornerTop = (offset) => {
        const range = document.createRange();
        range.setStart(text, offset);
        range.setEnd(text, offset + 1);
        return range.getBoundingClientRect().top;
      };
      return {
        drop: cornerTop(text.length - 1) - cornerTop(text.data.lastIndexOf("\n") + 1),
        overflow: el.scrollWidth - el.clientWidth,
        whiteSpace: getComputedStyle(el).whiteSpace,
      };
    });
    assert.equal(row.drop, 0, `Bottom corners differ by ${row.drop}px (white-space: ${row.whiteSpace})`);
    assert.ok(row.overflow > 0, "Wide art must scroll inside its pre");
    return { value: 0, errors };
  } finally {
    await context.close();
  }
}

async function keyboardFixture(url, s, answers = {}) {
  const fixture = await appPage(s.browser, url, { docs: someDocs(1), open: "Keep this\n\nKeep that", cpu: s.cpu, answers });
  const { page } = fixture;
  await page.locator(".home:not(.launch-frame) .doc-card:not(.guide-card)").click();
  const paragraphs = page.locator('.ProseMirror[contenteditable="true"] > p');
  // Opening finishes by placing the caret in the editor. Wait for it
  // before setting the starting caret for the keyboard checks.
  await page.waitForFunction(() => document.activeElement?.matches(".ProseMirror"));
  await paragraphs.last().click({ position: { x: 1, y: 4 } });
  return { ...fixture, paragraphs };
}

async function blankSelection(url, s) {
  const { page, context, errors, paragraphs } = await keyboardFixture(url, s);
  try {
    const key = (k) => page.keyboard.press(k);
    await key("Home");
    await key("Enter");
    await key("Enter");
    await key("Shift+ArrowUp");
    await key("Shift+ArrowUp");
    assert.deepEqual(await paragraphs.allTextContents(), ["Keep this", "", "", "Keep that"]);
    // Exactly one short stroke on each blank, none on the surrounding text.
    await page.waitForFunction(() => {
      const blanks = [...document.querySelectorAll(".ProseMirror > p")].filter((p) => !p.textContent);
      const ink = [...document.querySelectorAll(".selection-stroke")].map((e) => e.getBoundingClientRect());
      return ink.length === blanks.length && blanks.every((p) => {
        const r = p.getBoundingClientRect();
        return ink.some((i) => i.width > 0 && i.width < r.width / 2 && i.top + i.height / 2 >= r.top && i.top + i.height / 2 <= r.bottom);
      });
    }, null, { timeout: 5000 });
    await key("Delete");
    assert.deepEqual(await paragraphs.allTextContents(), ["Keep this", "Keep that"]);
    await paragraphs.first().click();
    await key("Home");
    for (let i = 0; i < 4; i++) await key("ArrowRight");
    await key("Shift+ArrowRight");
    assert.equal(await page.evaluate(() => getSelection().toString()), " ");
    await page.waitForFunction(() => document.querySelectorAll(".selection-stroke").length === 1);
    return { value: 0, errors };
  } finally { await context.close(); }
}

async function settingsKeyboard(url, s) {
  const { page, context, errors, paragraphs } = await keyboardFixture(url, s, {
    list_agents: [], addons_examples: [], addons_catalogue: "[]", update_status: { version: "1.0.0", enabled: false },
  });
  try {
    await page.keyboard.press("Control+,");
    const search = page.locator(".settings-search");
    await page.locator(".settings-nav button").first().click();
    await page.keyboard.type("font");
    assert.equal(await search.inputValue(), "font");
    await page.keyboard.press("Control+f");
    assert.ok(await search.evaluate((e) => document.activeElement === e));
    await page.locator(".settings-dialog button[title=Close]").click();
    await search.waitFor({ state: "hidden" });
    assert.deepEqual(await paragraphs.allTextContents(), ["Keep this", "Keep that"]);
    assert.ok(await paragraphs.last().evaluate((e) => e.parentElement === document.activeElement));
    return { value: 0, errors };
  } finally { await context.close(); }
}

async function dragging(url, s) {
  const { page, context, errors } = await openToType(url, s, "", {}, 4);
  // From the start of a paragraph near the top of the window.
  const from = await page.evaluate(() => {
    const boxes = [...document.querySelectorAll(".ProseMirror p, .ProseMirror h2, .ProseMirror h3")].map((p) => p.getBoundingClientRect());
    const r = boxes.find((r) => r.top > 100 && r.top < 450 && r.width > 200);
    return { x: r.left + 6, y: r.top + 8, width: Math.min(r.width - 20, 600) };
  });
  const times = await dragTimes(page, from);
  await context.close();
  return { value: quantile(times, 0.9), errors };
}

async function wholeDocument(url, s) {
  const { page, context, errors } = await openToType(url, s, "", {}, 4);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  await page.evaluate(() => {
    window.__menu = null;
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key !== "a" || window.__menu !== null) return;
        const t0 = e.timeStamp;
        const mo = new MutationObserver(() => {
          if (!document.querySelector(".whole-document-dialog")) return;
          mo.disconnect();
          requestAnimationFrame(() => setTimeout(() => (window.__menu = performance.now() - t0)));
        });
        mo.observe(document.body, { childList: true });
      },
      { capture: true },
    );
  });
  const blocks = () => page.evaluate(() => document.querySelector(".ProseMirror").childElementCount);
  const before = await blocks();
  await page.keyboard.press("Control+a");
  await page.waitForFunction(() => window.__menu !== null, null, { timeout: 60000 });
  const value = await page.evaluate(() => window.__menu);
  const focused = await page.evaluate(() => document.activeElement?.textContent ?? "");
  if (!focused.startsWith("Copy everything")) errors.push(`the menu's first item doesn't have the keyboard: "${focused}" has`);
  await page.keyboard.press("Control+c");
  const said = await page.waitForFunction(() => document.querySelector(".toast")?.textContent, null, { timeout: 20000 }).then((t) => t.jsonValue()).catch(() => "nothing");
  if (said !== "Copied the whole document") errors.push(`Ctrl+C in the menu said: ${said}`);
  else {
    const copied = await page.evaluate(() => navigator.clipboard.readText()).catch(() => null);
    if (copied !== null && copied.length < 300000) errors.push(`only ${copied.length} characters were copied`);
  }
  if (await page.evaluate(() => !document.activeElement?.classList.contains("ProseMirror"))) errors.push("the keyboard didn't go back to the document when the menu closed");
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Delete");
  await page.waitForTimeout(1500 * s.cpu);
  const emptied = await blocks();
  // (One paragraph, and what the app draws beside the text.)
  if (emptied > 8) errors.push(`Delete in the menu left ${emptied} blocks of ${before}`);
  await page.keyboard.press("Control+z");
  await page.waitForTimeout(3000 * s.cpu);
  const back = await blocks();
  if (back < before - 8) errors.push(`Ctrl+Z after deleting everything brought back ${back} blocks of ${before}`);
  await context.close();
  return { value, errors };
}

async function codePerKey(url, s) {
  const script = async (copies) => {
    const { page, context, errors } = await openToType(url, s, "", {}, copies);
    const cdp = await context.newCDPSession(page);
    await cdp.send("Performance.enable");
    const now = async () => (await cdp.send("Performance.getMetrics")).metrics.find((m) => m.name === "ScriptDuration").value;
    const before = await now();
    // Keys alone: stopped before the work that waits for a pause begins.
    await page.keyboard.type(SENTENCE, { delay: 120 });
    const value = (await now()) - before;
    await context.close();
    return { value, errors };
  };
  const short = await script(1);
  const long = await script(4);
  return { value: long.value / short.value, errors: [...short.errors, ...long.errors] };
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


async function action(url, s, button, shows) {
  const { page, context, errors } = await appPage(s.browser, url, { docs: someDocs(12), cpu: s.cpu });
  await until(page, ".home:not(.launch-frame) .doc-title");
  // Once launching is over (the editor's code loads after the home page
  // shows; a press in that moment waits for it: MAINTENANCE.md).
  await page.waitForTimeout(2500 * s.cpu);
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
