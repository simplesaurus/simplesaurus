// Check, in a real browser with the backend stood in for, that text can be
// selected with a finger where the web engine draws no handles
// (src/touch-selection.ts): the page is told it is WebKitGTK, and is given
// the events that sends.
//
//   node scripts/touch-selection-check.mjs [--no-build] [--engine webkit] [--shots DIR]
//
// Exits 1 with what went wrong. Not part of the tests: it needs a browser.
import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, appPage, someDocs, until } from "../perf/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const value = (k) => (args.includes(k) ? args[args.indexOf(k) + 1] : null);
const engine = value("--engine") ?? "chromium";
if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});
let wrong = 0;
const check = (ok, what, got) => {
  console.log(`${ok ? "ok  " : "FAIL"} ${what}${ok ? "" : `: ${JSON.stringify(got)}`}`);
  if (!ok) wrong++;
};
try {
  const open = `# Finger\n\nAlpha bravo charlie delta echo.\n\n| Left | Right |\n| --- | --- |\n| lima | mike |\n\n${Array.from({ length: 60 }, (_, i) => `Paragraph${i} has some words in it.`).join("\n\n")}`;
  const { page, errors } = await appPage(browser, server.resolvedUrls.local[0], {
    docs: someDocs(2),
    open,
    init: () => Object.defineProperty(navigator, "userAgent", { value: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15" }),
  });
  await until(page, ".home:not(.launch-frame)");
  await page.waitForTimeout(400);
  await page.locator(".doc-card:not(.guide-card)").first().click();
  await page.waitForSelector(".ProseMirror p");
  await page.waitForTimeout(1200);
  const before = errors.length;

  /** Where a word is on the screen: its left, right and middle. */
  const word = (w) =>
    page.evaluate((w) => {
      const walk = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT);
      for (let n = walk.nextNode(); n; n = walk.nextNode()) {
        const i = n.data.indexOf(w);
        if (i < 0) continue;
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + w.length);
        const b = r.getBoundingClientRect();
        return { left: b.left, right: b.right, x: (b.left + b.right) / 2, y: (b.top + b.bottom) / 2 };
      }
      return null;
    }, w);
  const fire = (type, x, y, kind = "touch") =>
    page.evaluate(
      ([type, x, y, kind]) => {
        const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: type === "contextmenu" ? 2 : 0 };
        const at = document.elementFromPoint(x, y) ?? document.body;
        at.dispatchEvent(type.startsWith("pointer") ? new PointerEvent(type, { ...init, pointerId: 7, pointerType: kind }) : new MouseEvent(type, init));
      },
      [type, x, y, kind],
    );
  /** Until the handles have been drawn again, however slowly that goes. */
  const settle = () => page.evaluate(() => new Promise((done) => setTimeout(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(done))), 60)));
  const longPress = async (at) => {
    await fire("pointerdown", at.x, at.y);
    await fire("contextmenu", at.x, at.y);
    await fire("pointerup", at.x, at.y);
    await settle();
  };
  const selected = () => page.evaluate(() => getSelection().toString());
  const handles = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".touch-handle")].map((h) => {
        const b = h.getBoundingClientRect();
        // The drop itself.
        return h.hidden ? null : { x: b.left + (h.classList.contains("start") ? 24 : 20), y: b.top + 10 };
      }),
    );
  /** Drag a handle so that its end of the text goes to (x, y). */
  const drag = async (i, x, y, hold = 0) => {
    const from = (await handles())[i];
    const tip = await page.evaluate((i) => {
      const h = document.querySelectorAll(".touch-handle")[i];
      const b = h.getBoundingClientRect();
      return { x: b.left + (i ? 10 : 34), y: b.top };
    }, i);
    await fire("pointerdown", from.x, from.y);
    const to = { x: x + from.x - tip.x, y: y + from.y - tip.y + 10 };
    for (const k of [0.3, 0.7, 1]) await fire("pointermove", from.x + (to.x - from.x) * k, from.y + (to.y - from.y) * k);
    await page.waitForTimeout(hold);
    await fire("pointerup", to.x, to.y);
    await settle();
  };
  const menu = () => page.locator(".menu").count();

  await longPress(await word("charlie"));
  check((await selected()) === "charlie", "a long press selects the word", await selected());
  check((await handles()).every(Boolean), "with a handle at each end", await handles());
  check((await menu()) === 0, "and no menu over it");
  if (value("--shots")) await page.screenshot({ path: `${value("--shots")}/touch-${engine}.png`, clip: { x: 200, y: 60, width: 900, height: 420 } });

  let w = await word("delta");
  await drag(1, w.right, w.y);
  check((await selected()) === "charlie delta", "the end is dragged on", await selected());
  w = await word("bravo");
  await drag(0, w.left, w.y);
  check((await selected()) === "bravo charlie delta", "and the start back", await selected());
  w = await word("Paragraph0");
  await drag(1, w.right, w.y);
  check(/^bravo charlie delta echo\.[\s\S]+Paragraph0$/.test(await selected()), "into a later paragraph", await selected());
  w = await word("Alpha");
  await drag(1, w.left, w.y);
  check((await selected()) === "Alpha ", "and past the other end", await selected());
  check((await handles()).every(Boolean), "both handles are still there", await handles());

  await longPress(await word("Alpha"));
  check((await menu()) > 0, "a long press on the selection opens its menu");
  check((await selected()) === "Alpha ", "and keeps the selection", await selected());
  await page.keyboard.press("Escape");
  await settle();

  await longPress(await word("Paragraph2"));
  const box = await page.locator(".editor-root").boundingBox();
  await drag(1, box.x + box.width / 2, box.y + box.height - 12, 900);
  const far = await selected();
  check(/Paragraph1\d/.test(far) && (await page.evaluate(() => document.querySelector(".editor-root").scrollTop)) > 100, "held at the bottom, it scrolls and goes on", far.slice(-60));

  await page.evaluate(() => (document.querySelector(".editor-root").scrollTop = 0));
  await page.waitForTimeout(500);
  await longPress(await word("lima"));
  check((await selected()) === "lima", "a long press in a table selects the word", await selected());
  check((await menu()) === 0, "and not the table's menu");

  // The mouse, once the finger's own fake press is past.
  await page.waitForTimeout(600);
  w = await word("bravo");
  await page.mouse.dblclick(w.x, w.y);
  await settle();
  check((await selected()).trim() === "bravo", "a double-click with a mouse selects a word", await selected());
  check((await handles()).every((h) => !h), "without handles", await handles());
  check(errors.length === before, "no new errors in the page", errors.slice(before));

  // Zen mode's bar, with the only way out of it, on a computer that has a
  // mouse as well (this one: its `hover` is true).
  await page.keyboard.press("Control+Alt+z");
  await page.mouse.move(600, 500);
  await page.waitForTimeout(400);
  const bar = () => page.evaluate(() => Number(getComputedStyle(document.querySelector(".doc-bar")).opacity));
  check((await bar()) === 0, "Zen mode hides the bar from a mouse", await bar());
  await fire("pointerdown", 600, 500);
  await fire("pointerup", 600, 500);
  await page.waitForTimeout(400);
  check((await bar()) === 1, "a finger brings it back", await bar());
  await page.waitForTimeout(300);
  await page.locator(".doc-bar").getByRole("button", { name: "More", exact: true }).click();
  check((await page.locator(".menu-item", { hasText: "Leave Zen mode" }).count()) === 1, "with the menu that leaves Zen mode");
} finally {
  await browser.close();
  await server.close();
}
process.exit(wrong ? 1 : 0);
