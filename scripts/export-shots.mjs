// What a document's exports look like: the app's own Export window, driven
// in a real browser with the backend stood in for, and each format's file
// rendered to pictures to look at.
//
//   node scripts/export-shots.mjs --md doc.md --out DIR [--formats html,pdf,word]
//        [--presets simplesaurus,academic,…] [--engine chromium|webkit] [--no-build]
//
// The document's own images (links such as images/chart.png) are read from
// beside the .md file, as the app reads them from beside the document.
//
// For each style it writes into DIR:
//   html-<style>.html, .png     the standalone page, and a picture of all of it
//   pdf-<style>.html, .pdf      the page the app prints (laid out in pages by
//                               its own script), and that page printed
//   pdf-<style>-N.png           each page of the PDF (needs pdftoppm)
//   pdf-<style>-pages.png       with --engine webkit: the pages as WebKit lays
//                               them out, one under another
//   word.docx, word.pdf, word-N.png   the Word file, and as LibreOffice shows
//                               it (needs soffice)
//
// The app makes its PDFs with WebKitGTK's printing; here Chromium prints
// the same page, so the page breaks are the app's own (they are made by the
// page's script, not the printer) but the last word on a PDF is the app's.
// Not part of `npm test`: it is for looking, after a change to print.ts,
// word.ts or export.ts.

import { build, preview } from "vite";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { EMPTY_LISTS, ENGINES, until } from "../perf/lib.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const get = (k, d) => {
  const i = args.indexOf(`--${k}`);
  return i >= 0 ? args[i + 1] : d;
};
const mdFile = get("md");
const out = get("out");
if (!mdFile || !out) throw new Error("--md <file.md> and --out <folder> are needed");
const md = fs.readFileSync(mdFile, "utf8");
const formats = get("formats", "html,pdf,word").split(",");
const ALL = ["simplesaurus", "academic", "school", "report", "book", "compact", "word", "docs", "latex"];
const presets = get("presets", ALL.join(",")).split(",");
// Its local images, as the backend would hand them over.
const images = {};
for (const m of md.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)/g)) {
  const at = path.join(path.dirname(mdFile), decodeURI(m[1]));
  if (!/^[a-z]+:/i.test(m[1]) && fs.existsSync(at)) images[m[1]] = fs.readFileSync(at).toString("base64");
}
fs.mkdirSync(out, { recursive: true });
const file = (name) => path.join(out, name);
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;

if (!args.includes("--no-build")) await build({ root, logLevel: "warn" });
const server = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const url = server.resolvedUrls.local[0];
const engine = get("engine", "chromium");
const browser = await ENGINES[engine].launch(engine === "chromium" ? { channel: "chromium" } : {});

/** PDF pages to pictures, at a size to read on a screen. */
function pictures(pdf, stem) {
  if (!has("pdftoppm")) return;
  spawnSync("pdftoppm", ["-png", "-r", get("dpi", "70"), pdf, file(stem)]);
}

try {
  const context = await browser.newContext({ viewport: { width: 1500, height: 1000 } });
  // The backend, stood in for; what the app hands it to save or print is kept.
  await context.addInitScript(
    ({ md, images, emptyLists }) => {
      let cb = 0;
      window.__kept = {};
      const doc = { id: "doc.md", title: "Document", preview: "", head: md.slice(0, 1500), modified: 1.7e12, created: 1.7e12 };
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
        transformCallback: () => ++cb,
        invoke: async (cmd, a = {}) => {
          if (cmd === "list_docs") return a.templates ? [] : [doc];
          if (cmd === "read_doc") return md;
          if (cmd === "image_read") {
            if (!(a.src in images)) throw new Error("no such image");
            return Uint8Array.from(atob(images[a.src]), (c) => c.charCodeAt(0)).buffer;
          }
          if (cmd === "get_settings") return { grammar: false, wordCompletion: false };
          if (cmd === "save_doc") return { id: a.id, found: null };
          // (Answered as if the person cancelled the Save dialog, so the
          // Export window stays open for the next one.)
          if (cmd === "export_pdf") return (window.__kept.pdf = a), null;
          if (cmd === "save_export") return (window.__kept.saved = a), null;
          // The system's folders (the home page asks for the home folder).
          if (cmd.startsWith("plugin:path|")) return "/home/you";
          if (emptyLists.includes(cmd)) return [];
          return null;
        },
      };
    },
    { md, images, emptyLists: EMPTY_LISTS },
  );
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(url);
  await until(page, ".home:not(.launch-frame) .doc-title");
  await page.locator(".doc-card:not(.guide-card)").first().click();
  await page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.locator("button[title^='Export']").first().click();
  await until(page, ".export-dialog");

  const pick = async (format, preset) => {
    await page.locator(`.export-dialog input[name="format"][value="${format}"]`).check();
    if (preset) await page.locator(`.export-preset[data-preset="${preset}"]`).click();
    await page.waitForTimeout(900);
  };
  /** Press Save as…, and give what the app handed the backend. */
  const saved = async (key) => {
    await page.evaluate(() => (window.__kept = {}));
    await page.locator(".export-dialog .go").click();
    await page.waitForFunction((k) => !!window.__kept[k], key, { timeout: 60000 });
    return page.evaluate((k) => window.__kept[k], key);
  };
  const bytesOf = (a) => Buffer.from(a.contents, a.base64 ? "base64" : "utf8");

  for (const preset of presets) {
    if (formats.includes("html")) {
      await pick("html", preset);
      const a = await saved("saved");
      const html = bytesOf(a).toString("utf8");
      fs.writeFileSync(file(`html-${preset}.html`), html);
      const view = await context.newPage();
      await view.setViewportSize({ width: 1100, height: 900 });
      await view.setContent(html, { waitUntil: "load" });
      await view.waitForTimeout(500);
      await view.screenshot({ path: file(`html-${preset}.png`), fullPage: true });
      await view.close();
      console.log(`html-${preset}`);
    }
    if (formats.includes("pdf")) {
      await pick("pdf", preset);
      const a = await saved("pdf");
      fs.writeFileSync(file(`pdf-${preset}.html`), a.html);
      if (engine === "chromium") {
        const view = await context.newPage();
        await view.setContent(a.html, { waitUntil: "load" });
        // As the app waits before printing (pdf.rs): the page lays itself out.
        await view.waitForTimeout(1800);
        await view.pdf({ path: file(`pdf-${preset}.pdf`), width: `${a.widthMm}mm`, height: `${a.heightMm}mm`, printBackground: true, margin: { top: "0", bottom: "0", left: "0", right: "0" } });
        await view.close();
        pictures(file(`pdf-${preset}.pdf`), `pdf-${preset}`);
      } else {
        // Another engine can't print to a file here: a picture of the
        // pages as it lays them out, one under another (WebKit is the
        // engine the app itself prints with on Linux and macOS).
        const view = await context.newPage();
        await view.setViewportSize({ width: 900, height: 1200 });
        await view.setContent(a.html, { waitUntil: "load" });
        await view.waitForTimeout(1800);
        await view.screenshot({ path: file(`pdf-${preset}-pages.png`), fullPage: true });
        await view.close();
      }
      console.log(`pdf-${preset}`);
    }
  }
  if (formats.includes("word")) {
    await pick("word", null);
    const a = await saved("saved");
    fs.writeFileSync(file("word.docx"), bytesOf(a));
    if (has("soffice")) {
      spawnSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", out, file("word.docx")], { stdio: "ignore" });
      if (fs.existsSync(file("word.pdf"))) pictures(file("word.pdf"), "word");
    }
    console.log("word");
  }
  if (errors.length) console.error(`page errors:\n  ${errors.join("\n  ")}`);
} finally {
  await browser.close();
  server.httpServer.close();
}
