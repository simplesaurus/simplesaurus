// Add-ons from the simplesaurus command: finding them, starting one as a
// program of its own and answering what it asks (src/addons/protocol.ts),
// so an agent can draw an add-on's block or run its commands on a document
// as the app does.

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parseManifest, ManifestError, type Manifest } from "../src/addons/manifest";
import { API_VERSION, sdkBehind } from "../src/addons/manifest";
import { mayConnect, networkArgs, prepareSandbox, sandboxArgs, sandboxEnv } from "./sandbox";
import { readDrawings, type Drawings } from "../src/addons/export-blocks";
import { addonBlocksIn } from "../src/addons/file-form";
import { Connection, allowed, documentHandlers, lineSplitter, type RenderResult, type RenderWant, type RunResult, type Theme } from "../src/addons/protocol";
import { programHandlers } from "../src/addons/programs";
import { CliRunner, programHome } from "./programs";

export interface Found {
  dir: string;
  /** Its own folder for files it keeps (sandbox.ts `dataDir`). */
  data: string;
  manifest: Manifest;
}

export interface Broken {
  dir: string;
  error: string;
}

/** The add-ons in `root` (the add-ons folder), in order of id, and the
 *  folders there that aren't working add-ons, with why. */
export function findAddons(root: string): { addons: Found[]; broken: Broken[] } {
  const addons: Found[] = [];
  const broken: Broken[] = [];
  let entries: fs.Dirent[] = [];
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { addons, broken };
  }
  for (const e of entries.filter((e) => e.isDirectory() && !e.name.startsWith(".")).sort((a, b) => a.name.localeCompare(b.name))) {
    const dir = path.join(root, e.name);
    try {
      const manifest = parseManifest(fs.readFileSync(path.join(dir, "addon.json"), "utf8"), e.name);
      if (!fs.existsSync(path.join(dir, manifest.main))) throw new ManifestError(`its program ${manifest.main} isn't there`);
      addons.push({ dir, data: path.join(path.dirname(root), "addon-data", manifest.id), manifest });
    } catch (err) {
      broken.push({ dir, error: err instanceof ManifestError ? err.message : "it has no addon.json" });
    }
  }
  return { addons, broken };
}

/** What a running add-on asks about, answered by whoever started it. */
export interface Answers {
  /** The document the add-on works on, by name; null for none. */
  document: string | null;
  read: () => string;
  write: (text: string) => void;
  notify: (message: string) => void;
  /** What it posts to its panel page (panel/post), if anything listens. */
  post?: (data: unknown) => void;
  /** The document's file, for programs that work in its folder. */
  file?: () => string | null;
}

export interface Running {
  connection: Connection;
  /** What the add-on wrote to standard error. */
  log: () => string;
  stop: () => Promise<void>;
}

/** How long an add-on has to start and say hello. */
const START_MS = 10_000;

/** What `node --version` says. */
const nodeVersion = (node: string) =>
  node === process.execPath ? process.version : spawnSync(node, ["--version"], { encoding: "utf8", windowsHide: true }).stdout ?? "";

/** Start `addon` with `node` (this command's own Node.js by default), in
 *  its sandbox (sandbox.ts). */
export async function startAddon(addon: Found, answers: Answers, node = process.execPath, appVersion = "0.0.0", theme: Theme = "light"): Promise<Running> {
  // The settings' folder: the add-on's data folder is <config>/addon-data/<id>.
  // Not strict: see cli/sandbox.ts. The app is.
  const connects = mayConnect(path.dirname(path.dirname(addon.data)), addon.manifest.id, addon.manifest.permissions);
  const network = networkArgs(connects, nodeVersion(node), false, (why) =>
    process.stderr.write(`warning: ${addon.manifest.name}: ${why}, so it can reach the network.\n`),
  );
  const real = prepareSandbox(addon.dir, addon.data);
  const program = path.join(real.dir, addon.manifest.main);
  const child = spawn(node, sandboxArgs(real.dir, real.data, program, network), { cwd: real.dir, env: sandboxEnv(real.data), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
  let log = "";
  child.stderr.setEncoding("utf8");
  child.stderr.on("data", (d: string) => (log = (log + d).slice(-20_000)));
  // Its programs (API 3): started for it in a sandbox of their own; their
  // output and end are told to it as they come.
  let tell: (method: string, params: unknown) => void = () => {};
  const own = programHome(path.dirname(path.dirname(addon.data)), addon.manifest.id);
  const runner = new CliRunner({ dir: real.dir, data: real.data, own, network: connects }, () => answers.file?.() ?? null, {
    output: (handle, stream, data) => tell("process/output", { handle, stream, data }),
    exit: (handle, code, error) => {
      programs.ended(handle);
      tell("process/exit", { handle, code, ...(error ? { error } : {}) });
    },
  });
  const programs = programHandlers(addon.manifest, runner, () => answers.document !== null);
  const handlers = { ...allowed(addon.manifest.permissions, documentHandlers({ name: () => answers.document, read: answers.read, write: answers.write }, answers.notify, addon.manifest.blocks.map((b) => b.language))), ...programs.handlers };
  const connection = new Connection((line) => child.stdin.write(line + "\n"), handlers, (method, params) => {
    if (method === "panel/post") answers.post?.((params as { data?: unknown }).data);
  });
  child.stdout.setEncoding("utf8");
  tell = (method, params) => connection.notify(method, params);
  child.stdout.on("data", lineSplitter((l) => connection.receive(l)));
  const gone = new Promise<void>((resolve) => {
    child.on("exit", (code) => {
      runner.stopAll(); // its programs stop with it
      connection.close(`${addon.manifest.name} stopped${code ? ` (exit ${code})` : ""}${log.trim() ? `: ${log.trim().split("\n").slice(-3).join(" ")}` : ""}`);
      resolve();
    });
    child.on("error", (e) => {
      connection.close(`${addon.manifest.name} couldn't start: ${e.message}`);
      resolve();
    });
  });
  child.stdin.on("error", () => {}); // it stopped while being written to: the exit says so
  const hello = await connection.request("initialize", { api: API_VERSION, app: { name: "simplesaurus", version: appVersion }, theme, storage: real.data }, START_MS);
  const behind = sdkBehind(addon.manifest.name, hello);
  if (behind) process.stderr.write(`warning: ${behind} (${path.join(addon.dir, "sdk.mjs")})\n`);
  return {
    connection,
    log: () => log,
    stop: async () => {
      if (!connection.isClosed) await connection.request("shutdown", {}, 2000).catch(() => {});
      child.stdin.end();
      const killed = setTimeout(() => child.kill(), 2000);
      await gone;
      clearTimeout(killed);
    },
  };
}

/** Start `addon`, ask it one thing, and stop it. */
export async function withAddon<T>(addon: Found, answers: Answers, ask: (r: Running) => Promise<T>, node?: string): Promise<T> {
  const r = await startAddon(addon, answers, node);
  try {
    return await ask(r);
  } finally {
    await r.stop();
  }
}

export const render = (r: Running, language: string, source: string, theme: Theme = "light", want: RenderWant[] = []) =>
  r.connection.request<RenderResult>("block/render", { language, source, theme, ...(want.length ? { want } : {}) });

/** Commands may take as long as they need, within reason. */
export const COMMAND_MS = 5 * 60_000;
export const run = (r: Running, command: string, args: string[], document: string | null) =>
  r.connection.request<RunResult>("command/run", { command, args, document }, COMMAND_MS);

/** The add-on's skill text, for agents, with how to call its commands. */
export function skillText(addon: Found): string {
  const m = addon.manifest;
  let own = "";
  if (m.skill) {
    try {
      own = fs.readFileSync(path.join(addon.dir, m.skill), "utf8").trim();
    } catch {
      /* said below: no skill file */
    }
  }
  const cmds = m.commands.map((c) => `- \`simplesaurus addon ${m.id} ${c.id} --doc <doc> …\`: ${c.description}`).join("\n");
  return [`# ${m.name} (Simplesaurus add-on ${m.id})`, m.description, own, cmds ? `Commands:\n${cmds}` : ""].filter(Boolean).join("\n\n") + "\n";
}

/** For an export: each add-on block's drawing in `md` (src/addons/export-blocks.ts),
 *  from the installed add-ons that draw them. Only those with blocks in it are
 *  started, and only to draw: they get no document. */
export async function exportDrawings(md: string, addons: Found[], want: RenderWant[]): Promise<{ drawings: Drawings; languages: string[] }> {
  const drawings: Drawings = new Map();
  const languages: string[] = [];
  const answers: Answers = { document: null, read: () => "", write: () => {}, notify: (m) => void process.stderr.write(`${m}\n`) };
  for (const addon of addons) {
    const own = addon.manifest.blocks.map((b) => b.language);
    languages.push(...own);
    if (!addonBlocksIn(md, own).length) continue;
    const got = await withAddon(addon, answers, (r) => readDrawings(md, own, (language, source, w) => render(r, language, source, "light", w), want)).catch((e: unknown) => {
      process.stderr.write(`${addon.manifest.name} couldn't draw its blocks, so they are exported as text: ${e instanceof Error ? e.message : String(e)}\n`);
      return new Map() as Drawings;
    });
    for (const [k, v] of got) drawings.set(k, v);
  }
  return { drawings, languages };
}
