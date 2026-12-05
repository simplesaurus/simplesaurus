// The Simplesaurus add-on library: copy this file into your add-on's folder
// and start your program with
//
//   import { addon } from "./sdk.mjs";
//   addon({
//     blocks: { gantt: ({ source, theme }) => ({ svg: "<svg …>", text: "…" }) },
//     commands: { sort: async (ctx) => { const d = await ctx.read(); … } },
//   });
//
// It speaks the add-on protocol (version 1, src/addons/protocol.ts in
// Simplesaurus) on standard input and output, so don't print to standard
// output yourself: console.log is sent to standard error, which is the
// add-on's log.
//
// A command gets `ctx`:
//   ctx.args            the words given after the command
//   ctx.document        the document's name, or null
//   await ctx.read()    { name, text, version } (needs document:read)
//   await ctx.edit(version, [{ from, to, insert }])   (needs document:edit)
//   await ctx.replace(read, newText)   the whole text, as one edit
//   await ctx.notify("Done")          (needs notify)
//   ctx.storage         the add-on's own folder, to keep files in
// and returns nothing, or { message } to show.
//
// An add-on runs sandboxed: it can reach the internet, read its own folder,
// and read and write `storage` (also given to `init`), and nothing else on
// the computer. Reading or writing anywhere else, or starting a program,
// fails with ERR_ACCESS_DENIED.

import { createInterface } from "node:readline";

export const API = 1;

export function addon({ blocks = {}, commands = {}, init } = {}) {
  // Whatever the add-on prints goes to the log, never into the protocol.
  console.log = (...a) => console.error(...a);
  console.info = console.log;

  let next = 1;
  let storage = null;
  const pending = new Map();
  const write = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\n");
  const ask = (method, params) =>
    new Promise((resolve, reject) => {
      const id = next++;
      pending.set(id, { resolve, reject });
      write({ id, method, params });
    });

  const ctxFor = (p) => ({
    args: Array.isArray(p.args) ? p.args.map(String) : [],
    document: typeof p.document === "string" ? p.document : null,
    read: () => ask("document/read", {}),
    edit: (version, edits) => ask("document/edit", { version, edits }),
    replace: (read, text) => ask("document/edit", { version: read.version, edits: [{ from: 0, to: read.text.length, insert: text }] }),
    notify: (message) => ask("notify", { message }),
    storage,
  });

  const methods = {
    initialize: async (p) => {
      storage = typeof p.storage === "string" ? p.storage : null;
      if (init) await init(p);
      return {};
    },
    "block/render": async (p) => {
      const draw = blocks[p.language];
      if (!draw) throw Object.assign(new Error(`this add-on doesn't draw ${p.language}`), { code: -32602 });
      return (await draw({ source: String(p.source ?? ""), theme: p.theme === "dark" ? "dark" : "light", language: p.language })) ?? {};
    },
    "command/run": async (p) => {
      const run = commands[p.command];
      if (!run) throw Object.assign(new Error(`no command ${p.command}`), { code: -32601 });
      return (await run(ctxFor(p))) ?? {};
    },
    shutdown: async () => {
      setTimeout(() => process.exit(0), 10);
      return {};
    },
  };

  const lines = createInterface({ input: process.stdin });
  lines.on("line", async (line) => {
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      return;
    }
    if (typeof msg.method === "string") {
      const h = methods[msg.method];
      if (msg.id === undefined || msg.id === null) return; // notifications: none yet
      if (!h) return write({ id: msg.id, error: { code: -32601, message: `no method ${msg.method}` } });
      try {
        write({ id: msg.id, result: await h(msg.params ?? {}) });
      } catch (e) {
        write({ id: msg.id, error: { code: typeof e?.code === "number" ? e.code : -32603, message: e?.message ?? String(e) } });
      }
    } else if (pending.has(msg.id)) {
      const p = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) p.reject(Object.assign(new Error(msg.error.message), { code: msg.error.code }));
      else p.resolve(msg.result);
    }
  });
  // Simplesaurus closed its end: nothing more will come.
  lines.on("close", () => process.exit(0));
}
