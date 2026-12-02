// Check leaving a document in a real browser, with the backend stood in
// for: the home page comes at once whatever the save is doing, the save is
// made behind it, and a document left unsaved opens again as it was left.
//
//   node scripts/leave-check.mjs [--no-build] [--engine webkit]
//
// Exits 1 with what went wrong. Not part of the tests: it needs a browser.

import { build, preview } from "vite";
import { fileURLToPath } from "node:url";
import { ENGINES, someDocs, until } from "../perf/lib.mjs";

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
  const context = await browser.newContext({ viewport: { width: 1300, height: 900 } });
  const errors = [];
  await context.addInitScript((docs) => {
    // The stand-in backend: files in memory, saves that can be slow or fail.
    const files = Object.fromEntries(docs.map((d) => [d.id, d.head]));
    const b = (window.__backend = { files, saves: [], slow: 0, fails: false });
    let cb = 0;
    const answer = async (cmd, a) => {
      if (cmd === "list_docs") return a.templates ? [] : docs;
      if (cmd === "read_doc") return files[a.id] ?? "";
      if (cmd === "get_settings") return {};
      if (cmd === "save_doc") {
        if (b.slow) await new Promise((r) => setTimeout(r, b.slow));
        if (b.fails) throw new Error("The disk is full");
        if (a.base !== null && a.base !== undefined && files[a.id] !== a.base) return { id: a.id, found: files[a.id] };
        files[a.id] = a.content;
        b.saves.push({ id: a.id, content: a.content });
        return { id: a.id, found: null };
      }
      if (["list_folders", "list_trash", "library_words", "ai_models", "kept_folders", "list_other_docs", "sync_locations", "runnable_agents"].includes(cmd)) return [];
      return null;
    };
    window.__TAURI_INTERNALS__ = {
      metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
      transformCallback: () => ++cb,
      invoke: (cmd, a) => answer(cmd, a ?? {}),
    };
  }, someDocs(2).map((d, i) => ({ ...d, head: `# Document ${i}\n\nSome words.\n` })));
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(args.includes("--stacks") ? (e.stack ?? e.message) : e.message));
  await page.goto(server.resolvedUrls.local[0]);
  await until(page, ".home");
  const before = errors.length;

  const open = async (n) => {
    await page.locator(".doc-card, .card").nth(n).click();
    await until(page, ".ProseMirror");
    await page.waitForTimeout(700);
  };
  const type = async (text) => {
    await page.locator(".ProseMirror").click();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(text);
  };
  const back = async () => {
    const t0 = Date.now();
    await page.locator('[title="Back to documents"]').first().click();
    await page.waitForFunction(() => !!document.querySelector(".home") && !document.querySelector(".ProseMirror"), null, { timeout: 15000, polling: 16 });
    return Date.now() - t0;
  };
  const backend = (f) => page.evaluate(f);

  // 1. A slow save: the home page doesn't wait for it, and it is made.
  await open(0);
  await backend(() => (window.__backend.slow = 3000));
  await type(" leftslow");
  const took = await back();
  check(took < 1500, `the home page comes without waiting for a 3 s save (${took} ms)`);
  check(!(await page.locator(".dialog-overlay").count()), "nothing is asked on the way");
  await page.waitForFunction(() => window.__backend.saves.some((s) => s.content.includes("leftslow")), null, { timeout: 15000 }).catch(() => {});
  check(await backend(() => window.__backend.files["d0.md"].includes("leftslow")), "what was typed is in the file afterwards");

  // 2. A failing save: left without a question, said, opened again as it
  //    was left, and saved once the disk works.
  await backend(() => ((window.__backend.slow = 0), (window.__backend.fails = true)));
  await open(1);
  await type(" leftfailing");
  await page.waitForTimeout(400);
  const took2 = await back();
  check(took2 < 1500, `the home page comes while saving is failing (${took2} ms)`);
  check(!(await page.locator(".dialog-overlay").count()), "no question about leaving a document whose save failed");
  await page.waitForFunction(() => [...document.querySelectorAll(".toast")].some((t) => /isn.t saved yet/.test(t.textContent)), null, { timeout: 8000 }).catch(() => {});
  check(await page.evaluate(() => [...document.querySelectorAll(".toast")].some((t) => /isn.t saved yet/.test(t.textContent))), "it says the document isn't saved yet");
  check(!(await backend(() => window.__backend.files["d1.md"].includes("leftfailing"))), "(the file hasn't got it yet)");
  await open(1);
  check(await page.evaluate(() => document.querySelector(".ProseMirror").textContent.includes("leftfailing")), "opened again, it has what was typed before leaving");
  await backend(() => (window.__backend.fails = false));
  await page.waitForFunction(() => window.__backend.files["d1.md"].includes("leftfailing"), null, { timeout: 15000 }).catch(() => {});
  check(await backend(() => window.__backend.files["d1.md"].includes("leftfailing")), "and it is saved once the disk works");
  await back();
  check(errors.length === before, `no new errors in the page (${errors.slice(before).join("; ") || "none"})`);
} finally {
  await browser.close();
  server.httpServer.close();
}
if (wrong.length) {
  console.error(`\n${wrong.length} wrong`);
  process.exit(1);
}
