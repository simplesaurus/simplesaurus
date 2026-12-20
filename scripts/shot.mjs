// Screenshot a screen of the app, in a real browser with the backend stood
// in for (perf/lib.mjs `appPage`): to check a change to the interface
// without starting the app, and to capture screens for the website.
//
//   node scripts/shot.mjs --out home.png [--docs 8 | --docs-dir DIR] [--open doc.md]
//        [--click ".selector"]… [--press Control+a]… [--hover ".selector"] [--wait ".selector"] [--pause ms] [--width 1300 --height 900]
//        [--scale 2] [--dark] [--engine webkit] [--no-build] [--answer cmd=json]… [--eval js]…
//
// --docs: that many documents on the home page (--docs-dir: the .md files
// in DIR, newest first in the order listed); --open: open this file's
// text as a document (after the home page); --click: press these in turn; --press: then these keys;
// --hover: rest the pointer on this after the clicks (for hover cards);
// --wait: wait for this before the picture; --answer: what a backend
// command answers (first_run=true shows the welcome); --eval: print what
// this expression gives in the page, before the picture (styles, sizes). Builds first (npm run build's
// window part) unless --no-build.

import { build, preview } from "vite";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { ENGINES, appPage, someDocs, until } from "../perf/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const get = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const all = (k) => args.flatMap((a, i) => (a === `--${k}` ? [args[i + 1]] : []));
const out = get("out");
if (!out) throw new Error("--out <file.png> is needed");

if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const url = server.resolvedUrls.local[0];
const engine = get("engine", "chromium");
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});
try {
  const dir = get("docs-dir");
  const docs = dir
    ? fs.readdirSync(dir).filter((f) => f.endsWith(".md")).sort().map((f, i) => {
        const head = fs.readFileSync(`${dir}/${f}`, "utf8");
        return { id: f, title: /^# (.+)$/m.exec(head)?.[1] ?? f, preview: "", head, modified: 1.795e12 - i * 3.6e6, created: 1.79e12 };
      })
    : someDocs(Number(get("docs", "0")));
  const openFile = get("open");
  const open = openFile ? fs.readFileSync(openFile, "utf8") : "";
  const viewport = { width: Number(get("width", "1300")), height: Number(get("height", "900")) };
  const answers = Object.fromEntries(all("answer").map((a) => [a.slice(0, a.indexOf("=")), JSON.parse(a.slice(a.indexOf("=") + 1))]));
  const { page, errors } = await appPage(browser, url, { docs: openFile && !docs.length ? [{ id: "doc.md", title: "Document", preview: "", head: open, modified: 1.7e12, created: 1.7e12 }] : docs, open, viewport, answers, scale: Number(get("scale", "1")) });
  if (args.includes("--dark")) await page.emulateMedia({ colorScheme: "dark" });
  await until(page, ".home");
  if (openFile) {
    await page.locator(".doc-card, .card").first().click();
    await until(page, ".ProseMirror");
    await page.waitForTimeout(600);
  }
  for (const sel of all("click")) {
    await page.locator(sel).first().click();
    await page.waitForTimeout(250);
  }
  const hover = get("hover");
  if (hover) {
    await page.locator(hover).first().hover();
    await page.waitForTimeout(700);
  }
  for (const keys of all("press")) {
    await page.keyboard.press(keys);
    await page.waitForTimeout(250);
  }
  const wait = get("wait");
  if (wait) await until(page, wait);
  await page.waitForTimeout(300 + Number(get("pause", "0")));
  for (const js of all("eval")) console.log(JSON.stringify(await page.evaluate(js), null, 1));
  await page.screenshot({ path: out, scale: Number(get("scale", "1")) > 1 ? "device" : "css" });
  if (errors.length) console.error(`page errors:\n  ${errors.join("\n  ")}`);
  console.log(out);
} finally {
  await browser.close();
  server.httpServer.close();
}
