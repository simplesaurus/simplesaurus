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
//   await ctx.blocks(language)        the document's blocks of yours, as
//                       [{ source }] (needs document:read)
//   await ctx.updateBlocks(language, (source, i) => newSource)
//                       change them: return a new source, or undefined to
//                       leave one; each is drawn again (needs document:edit).
//                       Gives how many changed.
//
// Your blocks are kept in the file as Simplesaurus keeps diagrams: your
// text drawing (`text` from the block's draw function) in a ```text block,
// so the file shows it anywhere, and the source hidden at the end. Use
// ctx.blocks and ctx.updateBlocks rather than editing them as text.
// and returns nothing, or { message } to show.
//
// An add-on runs sandboxed: it can reach the internet, read its own folder,
// and read and write `storage` (also given to `init`), and nothing else on
// the computer. Reading or writing anywhere else, or starting a program,
// fails with ERR_ACCESS_DENIED.

import { createInterface } from "node:readline";

export const API = 1;

// --- Blocks in the file (src/addons/file-form.ts in Simplesaurus) ---------

/** The hash linking a drawing to its source (FNV-1a, as Simplesaurus's). */
export function hash(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, "0");
}
const escape = (s) => s.replace(/&(?=#45;)/g, "&amp;").replace(/--(?=>)/g, "-&#45;");
const unescape = (s) => s.replace(/-&#45;>/g, "-->").replace(/&amp;(?=#45;)/g, "&");
const comment = (language, art, source) => {
  const body = escape(source.trimEnd());
  return `<!-- simplesaurus:addon ${language} ${hash(art)}${body ? `\n${body}\n-->` : " -->"}`;
};
/** A drawing as text for the file: the text form, or else the source. */
export const artOf = (r, source) => ((r && r.text ? r.text.trimEnd() : "") || source.trimEnd()).replace(/^```/gm, "``\u200b`");

/** `language`'s blocks in a document's text, in order: drawn ones (with
 *  where their drawing and hidden source are) and ones written as source
 *  (a ```<language> block). */
export function blocksIn(text, language) {
  const found = [];
  const drawings = [...text.matchAll(/^```text\n([\s\S]*?)\n```[ \t]*$/gm)].map((m) => ({ at: m.index, end: m.index + m[0].length, art: m[1], claimed: false }));
  for (const m of text.matchAll(/^<!--\s*simplesaurus:addon[ \t]+([a-z][a-z0-9-]*)[ \t]+([0-9a-f]{8})[ \t]*(?:\n([\s\S]*?))?\n?-->[ \t]*$/gm)) {
    if (m[1] !== language) continue;
    const d = drawings.find((x) => !x.claimed && hash(x.art) === m[2]);
    if (!d) continue;
    d.claimed = true;
    found.push({ source: unescape(m[3] ?? ""), at: d.at, drawing: [d.at, d.end], hidden: [m.index, m.index + m[0].length] });
  }
  const re = new RegExp("^```" + language + "[ \\t]*\\n([\\s\\S]*?)^```[ \\t]*$", "gm");
  for (const m of text.matchAll(re)) found.push({ source: m[1].replace(/\n$/, ""), at: m.index, written: [m.index, m.index + m[0].length] });
  return found.sort((a, b) => a.at - b.at);
}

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

  const drawText = async (language, source) => {
    const draw = blocks[language];
    const r = draw ? await draw({ source, theme: "light", language }) : null;
    if (r && r.error) throw new Error(r.error);
    return artOf(r, source);
  };
  const ctxFor = (p) => ({
    args: Array.isArray(p.args) ? p.args.map(String) : [],
    document: typeof p.document === "string" ? p.document : null,
    read: () => ask("document/read", {}),
    edit: (version, edits) => ask("document/edit", { version, edits }),
    replace: (read, text) => ask("document/edit", { version: read.version, edits: [{ from: 0, to: read.text.length, insert: text }] }),
    notify: (message) => ask("notify", { message }),
    storage,
    blocks: async (language) => blocksIn((await ask("document/read", {})).text, language).map((b) => ({ source: b.source })),
    updateBlocks: async (language, change) => {
      const d = await ask("document/read", {});
      const edits = [];
      const added = [];
      let i = 0;
      for (const b of blocksIn(d.text, language)) {
        const next = await change(b.source, i++);
        if (next === undefined || next === null || (next === b.source && b.drawing)) continue;
        const art = await drawText(language, next);
        const block = "```text\n" + art + "\n```";
        if (b.drawing) {
          edits.push({ from: b.drawing[0], to: b.drawing[1], insert: block });
          edits.push({ from: b.hidden[0], to: b.hidden[1], insert: comment(language, art, next) });
        } else {
          // Written as source: drawn into the file's form.
          edits.push({ from: b.written[0], to: b.written[1], insert: block });
          added.push(comment(language, art, next));
        }
      }
      if (added.length) edits.push({ from: d.text.length, to: d.text.length, insert: (d.text.endsWith("\n") ? "\n" : "\n\n") + added.join("\n\n") + "\n" });
      if (edits.length) await ask("document/edit", { version: d.version, edits });
      return edits.length - added.length && i ? edits.filter((e) => e.insert.startsWith("```")).length : 0;
    },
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
