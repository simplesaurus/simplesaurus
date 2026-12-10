// Where the window's script time goes, by source file: the speed checks'
// scenes run in Chromium with its profiler on, and each sample put down
// to the file it came from (through the build's source maps). For
// deciding what is worth making faster, or moving out of the window.
//
//   node perf/profile.mjs                 every scene
//   node perf/profile.mjs --only=typing   scenes whose name has this in it
//   node perf/profile.mjs --json=out.json the figures as JSON too
//
// It builds into a folder of its own (with source maps), not dist/.
// The profiler sees the window's main thread only, not its workers; and
// time the browser spends on layout and drawing is "(program)", which is
// why each scene also prints the browser's own split of its time.

import { build, preview } from "vite";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { ENGINES, GUIDE, appPage, longDoc, someDocs, until } from "./lib.mjs";

const { SourceMapConsumer } = createRequire(import.meta.url)("source-map-js");
const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const only = args.find((a) => a.startsWith("--only="))?.slice(7);
const jsonOut = args.find((a) => a.startsWith("--json="))?.slice(7);
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "simplesaurus-profile-"));

const say = (line) => {
  console.log(line);
  const p = process.env.PROG_PROGRESS;
  if (p && line.startsWith("progress ")) fs.writeFileSync(p, line.slice(9) + "\n");
};

/** Start the profiler and note the browser's own clocks. */
async function start(page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
  const before = await clocks(cdp);
  await cdp.send("Profiler.start");
  return { cdp, before };
}

async function clocks(cdp) {
  const { metrics } = await cdp.send("Performance.getMetrics");
  return Object.fromEntries(metrics.map((m) => [m.name, m.value]));
}

async function stop({ cdp, before }) {
  const { profile } = await cdp.send("Profiler.stop");
  const after = await clocks(cdp);
  const ms = (k) => Math.round((after[k] - before[k]) * 1000);
  return { profile, browser: { task: ms("TaskDuration"), script: ms("ScriptDuration"), layout: ms("LayoutDuration"), style: ms("RecalcStyleDuration") } };
}

const home = (page) => until(page, ".home:not(.launch-frame) .doc-title");
const canType = (page, copies) =>
  page.waitForFunction(() => document.querySelector(".ProseMirror")?.getAttribute("contenteditable") === "true", null, { timeout: 120000 * copies, polling: 16 });

/** A document open and settled, the cursor in a paragraph mid-screen. */
async function opened(browser, url, copies) {
  const { page, context } = await appPage(browser, url, { docs: someDocs(3), open: copies > 1 ? longDoc(copies) : GUIDE });
  await home(page);
  await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
  await canType(page, copies);
  await page.waitForTimeout(3000 * copies);
  await page.evaluate(() => {
    const r = document.querySelector(".editor-root");
    r.scrollTop = (r.scrollHeight - r.clientHeight) / 2;
  });
  await page.waitForTimeout(500);
  return { page, context };
}

async function sceneLaunch(browser, url) {
  const { page, context } = await appPage(browser, url, { docs: someDocs(40) });
  await home(page);
  await page.waitForTimeout(2000);
  const p = await start(page);
  await page.reload();
  await home(page);
  await page.waitForTimeout(2500); // the editor's code, loaded after
  const out = await stop(p);
  await context.close();
  return out;
}

const sceneOpen = (copies) => async (browser, url) => {
  const { page, context } = await appPage(browser, url, { docs: someDocs(3), open: copies > 1 ? longDoc(copies) : GUIDE });
  await home(page);
  await page.waitForTimeout(3000);
  const p = await start(page);
  await page.evaluate(() => document.querySelector(".doc-card:not(.guide-card)").click());
  await canType(page, copies);
  await page.waitForTimeout(3000 * copies); // the first checks of a new document
  const out = await stop(p);
  await context.close();
  return out;
};

const sceneType = (copies) => async (browser, url) => {
  const { page, context } = await opened(browser, url, copies);
  const box = await page.evaluate(() => {
    const mid = innerHeight / 2;
    const ps = [...document.querySelectorAll(".ProseMirror > p")].filter((p) => p.offsetParent);
    const near = (p) => Math.abs(p.getBoundingClientRect().top - mid);
    const r = ps.reduce((a, b) => (near(b) < near(a) ? b : a)).getBoundingClientRect();
    return { x: r.left + 40, y: r.top + 8 };
  });
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(500);
  const p = await start(page);
  for (const ch of " The quick brown fox jumps over the lazy dog, and then it does so again.") {
    await page.keyboard.type(ch);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(2500); // what waits for a pause: grammar, saving
  const out = await stop(p);
  await context.close();
  return out;
};

const sceneScroll = (copies) => async (browser, url) => {
  const { page, context } = await opened(browser, url, copies);
  await page.mouse.move(650, 450);
  const p = await start(page);
  for (let i = 0; i < 200; i++) {
    await page.mouse.wheel(0, i < 100 ? 160 : -160);
    await page.waitForTimeout(30);
  }
  await page.waitForTimeout(1000);
  const out = await stop(p);
  await context.close();
  return out;
};

const SCENES = {
  "launch (40 documents on the home page)": sceneLaunch,
  "open, 15,000 words": sceneOpen(1),
  "open, 60,000 words": sceneOpen(4),
  "typing, 15,000 words": sceneType(1),
  "typing, 60,000 words": sceneType(4),
  "scrolling, 15,000 words": sceneScroll(1),
  "scrolling, 60,000 words": sceneScroll(4),
};

const maps = new Map();
/** The source map of a built file, by its address (null: none). */
function mapOf(url) {
  if (maps.has(url)) return maps.get(url);
  let map = null;
  try {
    const file = path.join(outDir, new URL(url).pathname);
    map = new SourceMapConsumer(JSON.parse(fs.readFileSync(file + ".map", "utf8")));
  } catch {}
  maps.set(url, map);
  return map;
}

/** A frame's place in the source, from its place in the built file. */
const origin = (f) => (f.lineNumber < 0 ? null : mapOf(f.url)?.originalPositionFor({ line: f.lineNumber + 1, column: Math.max(0, f.columnNumber) }));

/** Where a frame's code came from: "src/home.ts", "prosemirror-view" (a
 *  package), or the profiler's own names for the browser's time. */
function owner(f) {
  if (!f.url) return f.functionName.startsWith("(") ? f.functionName : "(browser)";
  if (f.url.startsWith("wasm:")) return "(wasm)";
  const src = origin(f)?.source;
  if (!src) return `(built) ${path.basename(new URL(f.url).pathname).replace(/-[\w-]{8}\./, ".")}`;
  const mod = src.split("node_modules/").pop();
  if (src.includes("node_modules/")) return mod.startsWith("@") ? mod.split("/").slice(0, 2).join("/") : mod.split("/")[0];
  // (A source's address may be the whole path to it on this computer.)
  return src.includes("/src/") ? src.slice(src.lastIndexOf("/src/") + 1) : src.replace(/^(\.\.\/)+/, "");
}

/** Self time (ms) by owner and by function, for the samples of a profile. */
function tally(profile) {
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  const owners = {};
  const fns = {};
  profile.samples.forEach((id, i) => {
    const f = byId.get(id).callFrame;
    const ms = (profile.timeDeltas[i] ?? 0) / 1000;
    const o = owner(f);
    owners[o] = (owners[o] ?? 0) + ms;
    if (o.startsWith("src/")) {
      const pos = origin(f);
      const k = `${o}:${pos?.line ?? "?"} ${f.functionName || "(anonymous)"}`;
      fns[k] = (fns[k] ?? 0) + ms;
    }
  });
  return { owners, fns };
}

const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, n);

say("Building with source maps…");
await build({ root, logLevel: "warn", build: { sourcemap: true, outDir, emptyOutDir: true } });
const server = await preview({ root, build: { outDir }, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const url = server.resolvedUrls.local[0];
const browser = await ENGINES.chromium.launch({ channel: "chromium" });
const names = Object.keys(SCENES).filter((n) => !only || n.includes(only));
const results = {};
let done = 0;
for (const name of names) {
  say(`progress ${done}/${names.length} ${name}`);
  try {
    const { profile, browser: b } = await SCENES[name](browser, url);
    const { owners, fns } = tally(profile);
    const idle = owners["(idle)"] ?? 0;
    delete owners["(idle)"];
    const busy = Object.values(owners).reduce((a, x) => a + x, 0);
    const ours = Object.entries(owners).filter(([o]) => o.startsWith("src/")).reduce((a, [, x]) => a + x, 0);
    results[name] = { browser: b, busy, idle, ours, owners, fns };
    console.log(`\n== ${name}`);
    console.log(`   browser's clocks: tasks ${b.task} ms, of which script ${b.script}, layout ${b.layout}, styles ${b.style}`);
    console.log(`   profiler: busy ${busy.toFixed(0)} ms, of which the app's own files ${ours.toFixed(0)} ms (${((100 * ours) / busy).toFixed(0)}%)`);
    for (const [o, ms] of top(owners, 14)) console.log(`   ${ms.toFixed(0).padStart(6)} ms ${((100 * ms) / busy).toFixed(0).padStart(3)}%  ${o}`);
    console.log("   the app's own functions:");
    for (const [k, ms] of top(fns, 8)) console.log(`   ${ms.toFixed(0).padStart(6)} ms  ${k}`);
  } catch (e) {
    console.log(`\n== ${name}\n   failed: ${String(e).split("\n")[0]}`);
  }
  done++;
}
say(`progress ${done}/${names.length} done`);
await browser.close();
await server.close();
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify(results, null, 1));
fs.rmSync(outDir, { recursive: true, force: true });
