// Live editing in an organisation's shared folder, end to end: members'
// apps (the real editor and Yjs code, in a browser, with the backend stood
// in for) through a real simplesaurus-server and its relay.
//
//   cargo build --release --manifest-path server/Cargo.toml
//   node scripts/org-live.mjs [--no-build]
//
// It makes a server of its own in a temporary folder (an organisation, an
// editor and a member who may only suggest), serves the built window, and
// checks:
//
//   1. two members in one room: what one types the other sees; a suggest
//      member's typing arrives as a suggestion; each app saves the same text;
//   2. the first person into a room whose copy is older than the last push:
//      the sync before filling brings the colleague's text in, and it stays
//      (the text the document opened with is not merged back over it).
//
// Run it after updating yrs, yjs or y-prosemirror, and after a change to
// joining a room (MAINTENANCE.md: Other pins and checks; Organisations).
// Exit status 1 if a check fails. Not part of `npm test`: it needs the
// server built and takes a browser.

import { EMPTY_LISTS } from "../perf/lib.mjs";
import { build, preview } from "vite";
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";

const root = fileURLToPath(new URL("..", import.meta.url));
const program = path.join(root, "server/target/release", process.platform === "win32" ? "simplesaurus-server.exe" : "simplesaurus-server");
if (!fs.existsSync(program)) {
  console.error("Build the server first: cargo build --release --manifest-path server/Cargo.toml");
  process.exit(2);
}

/** A port nothing is using. */
const freePort = () =>
  new Promise((done) => {
    const s = net.createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => done(port));
    });
  });

// ------------------------------------------------------------- the server

const data = fs.mkdtempSync(path.join(os.tmpdir(), "ss-org-live-"));
/** Run a server command; the access key it prints, if it prints one. */
function admin(...args) {
  const r = spawnSync(program, [...args, "--data", data], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`simplesaurus-server ${args[0]} failed: ${r.stderr}`);
  return /^\s{2}(\S+)\s*$/m.exec(r.stdout)?.[1] ?? "";
}
const keys = { Ann: admin("setup", "Acme", "Ann"), Sam: admin("add-member", "Sam", "--role", "suggest"), Bea: admin("add-member", "Bea") };
const port = await freePort();
const SERVER = `http://127.0.0.1:${port}`;
const server = spawn(program, ["serve", "--data", data, "--listen", `127.0.0.1:${port}`], { stdio: "ignore" });
for (let i = 0; ; i++) {
  if (await fetch(`${SERVER}/api/org/live`, { method: "POST" }).then(() => true, () => false)) break;
  if (i === 50) throw new Error("the server didn't start");
  await new Promise((r) => setTimeout(r, 100));
}

// ---------------------------------------------------------------- the app

if (!process.argv.includes("--no-build")) await build({ root, logLevel: "warn" });
const site = await preview({ root, preview: { port: 0, strictPort: false }, logLevel: "warn" });
const url = site.resolvedUrls.local[0];
const browser = await chromium.launch({ channel: "chromium" });

/** A member's app with document `doc` (inside the folder "Acme") open.
 *  `file`: its text on this computer. `synced`: what a sync brings (the
 *  text a colleague pushed), if anything; from then on the file and the
 *  server's last text are that. */
async function member(name, role, doc, file, synced = null) {
  const page = await (await browser.newContext({ viewport: { width: 1100, height: 760 } })).newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  // The real server, from this side (the page itself can't: no CORS).
  await page.exposeFunction("orgLive", async (p) => {
    const r = await fetch(`${SERVER}/api/org/live`, { method: "POST", headers: { authorization: `Bearer ${keys[name]}`, "content-type": "application/json" }, body: JSON.stringify({ path: p }) });
    return r.json();
  });
  await page.addInitScript(
    ({ name, role, doc, file, synced, emptyLists }) => {
      const org = { organisation: "Acme", folder: "Acme", role, org_admin: false, server_admin: false };
      const id = `Acme/${doc}`;
      // The file on this computer, and what the server last had.
      const here = { disk: file, base: file, saves: [], merges: [] };
      window.__here = here;
      let cb = 0;
      window.__TAURI_INTERNALS__ = {
        metadata: { currentWindow: { label: "main" }, currentWebview: { windowLabel: "main", label: "main" } },
        transformCallback: () => ++cb,
        invoke: async (cmd, args) => {
          if (cmd === "list_docs") return args.templates ? [] : [{ id, title: "Plan", preview: "", head: here.disk, modified: Date.now(), created: Date.now() }];
          if (cmd === "list_folders") return ["Acme"];
          if (cmd === "read_doc") return here.disk;
          if (cmd === "get_settings") return { grammar: false, wordCompletion: false, shareName: name, org };
          if (cmd === "org_live") return window.orgLive(args.path);
          if (cmd === "org_base") return here.base;
          if (cmd === "org_sync") {
            // The sync brings the colleague's text into the file.
            if (synced !== null) here.disk = here.base = synced;
            return { result: synced !== null ? "pulled" : "up to date" };
          }
          if (cmd === "merge_text") {
            here.merges.push(args);
            // (Not the backend's merge: enough to see what was asked.)
            return { text: args.ours, conflicts: 0 };
          }
          if (cmd === "save_doc") {
            here.saves.push(args.content);
            here.disk = args.content;
            return { id: args.id, found: null };
          }
          if (emptyLists.includes(cmd)) return [];
          // The system's folders (the home page asks for the home folder).
          if (cmd.startsWith("plugin:path|")) return "/home/you";
          return null;
        },
      };
    },
    { name, role, doc, file, synced, emptyLists: EMPTY_LISTS },
  );
  await page.goto(url);
  await page.click(".doc-card:not(.guide-card) >> nth=0");
  await page.waitForSelector(".ProseMirror");
  return { page, errors, here: () => page.evaluate(() => window.__here) };
}

const text = async (p) => (await p.textContent(".ProseMirror")).replace(/\s+/g, " ");
let failed = 0;
const check = (what, ok, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${what}${ok || !detail ? "" : `\n        ${detail}`}`);
  if (!ok) failed++;
};

try {
  // 1. Two members in one room.
  console.log("Two members edit one document:");
  const file = "# Plan\n\nStart here.\n";
  const ann = await member("Ann", "edit", "plan.md", file);
  await ann.page.waitForTimeout(1500);
  const sam = await member("Sam", "suggest", "plan.md", file);
  await sam.page.waitForTimeout(2000);
  check("each sees the other is there", (await ann.page.locator(".presence > *").count()) > 0);
  await ann.page.click(".ProseMirror p >> nth=0");
  await ann.page.keyboard.press("End");
  await ann.page.keyboard.type(" Ann was here.");
  await sam.page.waitForTimeout(800);
  check("what an editor types, the other sees", (await text(sam.page)).includes("Ann was here."), await text(sam.page));
  await sam.page.click(".ProseMirror p >> nth=0");
  await sam.page.keyboard.press("End");
  await sam.page.keyboard.type(" And Sam.");
  await ann.page.waitForTimeout(800);
  check("what a suggest member types arrives", (await text(ann.page)).includes("And Sam."), await text(ann.page));
  check("and arrives as a suggestion", (await ann.page.locator(".ProseMirror [class*='suggest'], .ProseMirror ins, .ProseMirror .add").count()) > 0);
  await ann.page.waitForTimeout(1500);
  const [a, s] = [(await ann.here()).saves.at(-1), (await sam.here()).saves.at(-1)];
  check("each app saves its copy, the same text", !!a && a === s, `Ann: ${JSON.stringify(a)}\n        Sam: ${JSON.stringify(s)}`);
  check("no errors in either window", !ann.errors.length && !sam.errors.length, [...ann.errors, ...sam.errors].join("; "));
  await ann.page.context().close();
  await sam.page.context().close();

  // 2. First into a room, with a copy older than the last push.
  console.log("\nFirst into a room, with a copy older than a colleague's push:");
  const stale = "# Budget\n\nAs it was last week.\n";
  const pushed = "# Budget\n\nChanged by a colleague since.\n";
  const bea = await member("Bea", "edit", "budget.md", stale, pushed);
  await bea.page.waitForTimeout(3500);
  const shown = await text(bea.page);
  const b = await bea.here();
  check("the colleague's text is in the room", shown.includes("Changed by a colleague since."), shown);
  check("the older text is not put back", !shown.includes("As it was last week."), shown);
  check("nothing is merged back from the text the document opened with", !b.merges.some((m) => m.ours.includes("As it was last week.")), JSON.stringify(b.merges));
  check("and no save puts the older text back", !b.saves.some((t) => t.includes("As it was last week.")), JSON.stringify(b.saves));
  check("no errors in the window", !bea.errors.length, bea.errors.join("; "));
} finally {
  await browser.close();
  site.httpServer.close();
  server.kill();
  fs.rmSync(data, { recursive: true, force: true });
}
console.log(failed ? `\n${failed} failed.` : "\nAll as it should be.");
process.exit(failed ? 1 : 0);
