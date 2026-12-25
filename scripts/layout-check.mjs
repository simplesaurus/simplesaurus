// Check, in a real browser with the backend stood in for, that what is
// drawn is what the layout machine says is on screen (src/layout/,
// src/layout-driver.ts): the screen, the windows on top, the open menu and
// the panels beside a document. After every press the page is compared
// with the layout, and nothing asked for may have been refused.
//
//   node scripts/layout-check.mjs [--no-build] [--engine webkit]
//
// Exits 1 with what went wrong. Not part of the tests: it needs a browser.

import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, appPage, someDocs, until } from "../perf/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const engine = args.includes("--engine") ? args[args.indexOf("--engine") + 1] : "chromium";
if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});
const wrong = [];
const check = (ok, what) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}`);
  if (!ok) wrong.push(what);
};
try {
  const docs = someDocs(3).map((d, i) => ({ ...d, id: i === 2 ? `2026/d${i}.md` : d.id }));
  const { page, errors } = await appPage(browser, server.resolvedUrls.local[0], {
    docs,
    open: "# A document\n\nSome words, and a second sentence.\n",
    answers: { list_folders: ["2026", "2026/jan", "Work"], list_trash: [{ name: "t1", original: "old.md", folder: false, deleted: 1.7e12, title: "Old", head: "# Old\n", documents: 0 }] },
  });
  // (--stacks: where each error in the page came from, and at which step.)
  let step = "the start";
  if (args.includes("--stacks")) page.on("pageerror", (e) => console.log(`error after ${step}: ${e.stack ?? e.message}`));
  await until(page, ".home");
  await page.waitForTimeout(600);
  // (The stand-in backend answers some of the launch's questions with
  // nothing, which the page objects to: only what comes after counts.)
  const before = errors.length;

  /** The layout, and the page, as comparable facts. */
  const facts = () =>
    page.evaluate(() => {
      const l = window.__simplesaurusLayout.now();
      const shown = (sel) => [...document.querySelectorAll(sel)].filter((e) => !e.hidden).length;
      const home = document.querySelector(".home:not(.parked)");
      return {
        layout: {
          screen: l.screen.kind,
          windows: l.windows.filter((w) => w.kind !== "closing").length,
          menu: l.menu ? 1 : 0,
          left: l.screen.kind === "document" && l.screen.left ? 1 : 0,
          right: l.screen.kind === "document" && l.screen.right ? 1 : 0,
          trash: l.screen.kind === "home" && l.screen.showing === "trash",
          tab: l.screen.kind === "home" ? (l.screen.tab.kind === "folder" ? l.screen.tab.path : l.screen.tab.kind) : null,
        },
        page: {
          screen: home ? "home" : document.querySelector(".editor-page") ? "document" : "none",
          windows: shown(".dialog-overlay:not(.closing-notice)"),
          menu: shown(".menu"),
          left: shown(".attach-panel"),
          right: shown(".editor-body > .source-panel"),
          trash: !!document.querySelector(".home:not(.parked) .trash-head"),
        },
        said: JSON.stringify(l),
        refusals: [...window.__simplesaurusLayout.refusals],
      };
    });
  /** After a press: the page is the layout, and nothing was refused. */
  const same = async (what, { screen } = {}) => {
    await page.waitForTimeout(250);
    step = what;
    const f = await facts();
    const pageScreen = f.layout.screen === "guide" || f.layout.screen === "creating" ? "document" : f.layout.screen;
    const ok =
      f.page.screen === pageScreen &&
      f.page.windows === f.layout.windows &&
      f.page.menu === f.layout.menu &&
      f.page.left === f.layout.left &&
      f.page.right === f.layout.right &&
      f.page.trash === f.layout.trash &&
      (!screen || f.layout.screen === screen);
    check(ok, `${what}${ok ? "" : `: the page ${JSON.stringify(f.page)}, the layout ${f.said}`}`);
    if (f.refusals.length) check(false, `${what}: refused ${f.refusals.join("; ")}`);
    await page.evaluate(() => (window.__simplesaurusLayout.refusals.length = 0));
    return f;
  };
  const layout = () => page.evaluate(() => window.__simplesaurusLayout.now());
  const press = (sel) => page.locator(sel).first().click();
  const item = (label) => page.locator(".menu .menu-item", { hasText: label }).first().click();

  // ---------------------------------------------------------------- home
  await same("the home page at the start", { screen: "home" });
  await press('.home [title="Settings"]');
  let f = await same("Settings opens over the home page");
  check(f.layout.windows === 1, "the layout has Settings as its one window");
  await page.locator(".settings-dialog nav button:not([data-group])").nth(2).click();
  await same("another section of Settings");
  check((await layout()).windows[0].section !== "general", "the layout's Settings window has the section chosen");
  await page.keyboard.press("Escape");
  f = await same("Escape closes Settings");
  check(f.layout.windows === 0, "the layout has no window after Escape");

  await press(".sort-button");
  f = await same("the sort menu");
  check(f.layout.menu === 1, "the layout has the sort menu");
  await press(".import-none, .band-actions .text-button");
  f = await same("the Import menu takes the sort menu's place");
  check(f.page.menu === 1, "one menu is drawn");
  await page.keyboard.press("Escape");
  await same("Escape closes the menu");

  await page.locator(".doc-card").first().click({ button: "right" });
  await same("a card's menu");
  await item("Move to");
  f = await same("the Move to menu in its place");
  check((await layout()).menu?.kind === "moveTo", "the layout's menu is Move to");
  await page.mouse.click(5, 5);
  await same("a click outside closes the menu");

  await page.locator(".folder-tab", { hasText: "2026" }).first().click();
  f = await same("a folder's tab");
  check(f.layout.tab === "2026", `the layout's tab is the folder chosen (${f.layout.tab})`);
  await press(".trash-bin");
  f = await same("the trash in place of the documents");
  check(f.layout.trash, "the layout shows the trash");
  await page.locator(".trash-card .danger-text").first().click();
  f = await same("the question before deleting for good");
  check(f.layout.windows === 1, "the layout has the question");
  await page.locator(".confirm-dialog button", { hasText: "Cancel" }).click();
  await same("no takes the question away");
  await page.locator(".trash-head .text-button").first().click();
  f = await same("back to the documents");
  check(!f.layout.trash && f.layout.tab === "2026", `on the tab it was left on (${f.layout.tab})`);
  await page.locator(".folder-tab").first().click();
  await same("all files again");

  // ------------------------------------------------------------ a document
  await page.locator(".doc-card").first().click();
  await until(page, ".ProseMirror");
  await page.waitForTimeout(700);
  await same("a document open", { screen: "document" });

  await press('[title^="Export as"]');
  f = await same("the Export window");
  check(f.layout.windows === 1, "the layout has Export");
  await page.keyboard.press("Control+,");
  f = await same("Settings by its shortcut takes Export's place");
  check(f.page.windows === 1 && (await layout()).windows[0].kind === "settings", "one window is drawn, and it is Settings");
  await page.keyboard.press("Escape");
  await same("Escape closes it");

  await press(".corner-right");
  f = await same("the citations list beside the document");
  check(f.layout.right === 1, "the layout has a panel on the right");
  await press('[title="More"]');
  await same("the More menu");
  await item("Export");
  f = await same("Export from the menu");
  check(f.layout.windows === 1 && f.layout.menu === 0, "the menu went as the window opened");
  await page.keyboard.press("Escape");
  await press(".mode-button");
  await same("the Editing or Suggesting menu");
  await page.keyboard.press("Escape");
  await page.locator(".ProseMirror p").first().click({ button: "right" });
  await same("the text's own menu");
  await page.keyboard.press("Escape");
  await press('[title^="Word count"]');
  await same("the word count");
  // (Ctrl+W: the Back button is under the window.)
  await page.keyboard.press("Control+w");
  await page.waitForFunction(() => !!document.querySelector(".home:not(.parked)") && !document.querySelector(".ProseMirror"), null, { timeout: 15000 });
  f = await same("Back closes the window and the panel with the document", { screen: "home" });
  check(f.page.windows === 0 && f.page.right === 0, "nothing of the document's is left drawn");

  // ------------------------------------------------- the guide, and a new one
  await page.keyboard.press("F1");
  await until(page, ".ProseMirror");
  await page.waitForTimeout(500);
  await same("the documentation", { screen: "guide" });
  await press('[title="More"]');
  await same("its More menu");
  await page.keyboard.press("Escape");
  await press('[title="Back to documents"]');
  await page.waitForFunction(() => !!document.querySelector(".home:not(.parked)") && !document.querySelector(".ProseMirror"), null, { timeout: 15000 });
  await same("home again", { screen: "home" });

  check(errors.length === before, `no new errors in the page (${errors.slice(before).join("; ") || "none"})`);
} finally {
  await browser.close();
  server.httpServer.close();
}
if (wrong.length) {
  console.error(`\n${wrong.length} wrong`);
  process.exit(1);
}
