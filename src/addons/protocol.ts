// How Simplesaurus and an add-on talk: JSON-RPC 2.0, one message a line, on
// the add-on's standard input (to it) and standard output (from it), as a
// language server does. What it writes to standard error is its log.
//
// Either side can ask (a request, answered once) or tell (a notification).
// The same Connection is used by the app (the lines go through the Rust
// side, addons.rs) and by the simplesaurus command (cli/addons.ts), so an
// add-on works the same in both.
//
// Version 1 (API_VERSION in manifest.ts):
//
//   Simplesaurus asks the add-on
//     initialize   { api, app, theme, storage }                -> { sdk? }
//     block/render { language, source, theme, want? }          -> { svg?, text?, error?, link?, png? }
//                  (want: ["link", "png"], for exports: an add-on may ignore it)
//     command/run  { command, args, document: string | null }  -> { message? }
//     panel/message { data, document: string | null } -> anything  (its panel page asked: panel.ts)
//     shutdown     {}                                           -> {}
//
//   The add-on asks Simplesaurus (each checked against its permissions)
//     document/read                                  -> { name, text, version }  (document:read)
//     document/edit { version, edits: [{ from, to, insert }] } -> { version }   (document:edit)
//     document/insert { version, markdown, sources?, diagrams?, at? | section? (nth?) | after? }
//                   -> { version, keys, figures, warnings }               (document:edit)
//                   markdown citing [^ref] for each sources.ref, placing
//                   [[diagram:name]] for each diagrams.name, referring to
//                   figures as [[fig:name]]: put in as a block with proper
//                   citations, diagrams and figures (format/insert.ts); a
//                   diagram's kind may be one of the add-on's own blocks
//     notify        { message }                      -> {}                       (notify)
//
//   The add-on tells Simplesaurus
//     panel/post    { data }     to its panel page, if open (a notification)
//
// Version 3 adds the programs an add-on starts (programs.ts): it asks
// process/start, process/write, process/close and process/kill, and is told
// process/output and process/exit.
//
// Version 4 adds the locations a folder syncs with through an add-on
// (locations.ts). Simplesaurus asks the add-on:
//
//   location/connect { location, fields, secrets }     -> { title, config, folder? }
//                    the form, filled in: check it, say what it is
//   location/pull    { id, location, config, secrets } -> { files: [{ path, text | null }], messages? }
//                    what changed there since the last pull that was `kept`
//   location/kept    { id }                            -> {}
//                    Simplesaurus has the last pull: don't give it again
//   location/push    { id, location, config, secrets, changes: [{ path, from, text | null }], confirmed }
//                    -> { taken: [{ path, shown }], messages?, ask? }
//                    documents that changed here, to put there. `shown` is
//                    the document as that side has it now. `ask` ({ title,
//                    lines, ok }) says what needs a yes first, with nothing
//                    of those documents sent; asked again with `confirmed`.
//                    A location with `publish: true` in addon.json is given
//                    only documents the person published, moved without
//                    an edit, or deleted; `publish` is then true here too,
//                    so an add-on can refuse a Simplesaurus from before that.
//   location/removed { id }                            -> {}
//
// While it pulls, the add-on may tell it how many documents it has fetched of
// those there are: location/progress { id, done, total } (a notification).
//
// `messages` are [{ path?, text }], shown with the location in Settings.
//
// Offsets in edits count UTF-16 code units of the document's text, as
// JavaScript strings do. An edit made against an older version than the
// document's is refused (STALE): read again and redo it.

import type { Permission } from "./manifest";
import { InsertError, insertMarkdown } from "../format/insert";
import { dropDeletedFigures, renumberFigures } from "../figures";

export const ERRORS = {
  PARSE: -32700,
  INVALID: -32600,
  NO_METHOD: -32601,
  BAD_PARAMS: -32602,
  INTERNAL: -32603,
  /** The add-on lacks the permission the request needs. */
  NOT_ALLOWED: -32000,
  /** The document changed since the version the edit was made against. */
  STALE: -32001,
  /** No document is open (or none was given to the command). */
  NO_DOCUMENT: -32002,
  /** The request took longer than it may. */
  TIMEOUT: -32003,
  /** The add-on stopped before answering. */
  STOPPED: -32004,
} as const;

/** A request that was answered with an error, or never answered. */
export class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** The longest line read from an add-on; a longer one ends its connection. */
export const MAX_LINE = 16 * 1024 * 1024;
/** How long a request may take unless the caller says otherwise. */
export const DEFAULT_TIMEOUT_MS = 10_000;

type Handler = (params: unknown) => unknown;

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

/** One side of a conversation. Lines come in through `receive`, go out
 *  through `send`; `handlers` answer the other side's requests. */
export class Connection {
  private next = 1;
  private readonly pending = new Map<number, Pending>();
  private closed: string | null = null;

  constructor(
    private readonly send: (line: string) => void,
    private readonly handlers: Record<string, Handler> = {},
    private readonly onNotify: (method: string, params: unknown) => void = () => {},
  ) {}

  /** Ask the other side; rejects with RpcError on an error answer, after
   *  `timeoutMs`, or when the connection closes first. */
  request<T = unknown>(method: string, params: unknown = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    if (this.closed !== null) return Promise.reject(new RpcError(ERRORS.STOPPED, this.closed));
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new RpcError(ERRORS.TIMEOUT, `${method} took longer than ${Math.round(timeoutMs / 1000)}s`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  /** Tell the other side, expecting no answer. */
  notify(method: string, params: unknown = {}): void {
    if (this.closed === null) this.write({ jsonrpc: "2.0", method, params });
  }

  /** One line from the other side. */
  receive(line: string): void {
    if (this.closed !== null || !line.trim()) return;
    if (line.length > MAX_LINE) return this.close("the add-on sent a message over 16 MB");
    let msg: Record<string, unknown>;
    try {
      const v: unknown = JSON.parse(line);
      if (typeof v !== "object" || v === null || Array.isArray(v)) throw new Error();
      msg = v as Record<string, unknown>;
    } catch {
      // Not ours to answer (no id to answer to): a stray print to stdout.
      return;
    }
    const id = msg.id;
    if (typeof msg.method === "string") {
      if (id === undefined || id === null) return void this.onNotify(msg.method, msg.params ?? {});
      return void this.answer(id, msg.method, msg.params ?? {});
    }
    if (typeof id !== "number") return;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    const err = msg.error as { code?: unknown; message?: unknown } | undefined;
    if (err && typeof err === "object")
      p.reject(new RpcError(typeof err.code === "number" ? err.code : ERRORS.INTERNAL, typeof err.message === "string" ? err.message : "the add-on failed"));
    else p.resolve(msg.result);
  }

  /** No more messages: what is waiting is refused with `reason`. */
  close(reason: string): void {
    if (this.closed !== null) return;
    this.closed = reason;
    for (const p of this.pending.values()) {
      clearTimeout(p.timer);
      p.reject(new RpcError(ERRORS.STOPPED, reason));
    }
    this.pending.clear();
  }

  get isClosed(): boolean {
    return this.closed !== null;
  }

  private async answer(id: unknown, method: string, params: unknown) {
    const h = Object.prototype.hasOwnProperty.call(this.handlers, method) ? this.handlers[method] : undefined;
    if (!h) return this.write({ jsonrpc: "2.0", id, error: { code: ERRORS.NO_METHOD, message: `no method ${method}` } });
    try {
      const result = await h(params);
      this.write({ jsonrpc: "2.0", id, result: result ?? {} });
    } catch (e) {
      const code = e instanceof RpcError ? e.code : ERRORS.INTERNAL;
      this.write({ jsonrpc: "2.0", id, error: { code, message: e instanceof Error ? e.message : String(e) } });
    }
  }

  private write(msg: unknown) {
    try {
      this.send(JSON.stringify(msg));
    } catch (e) {
      this.close(e instanceof Error ? e.message : String(e));
    }
  }
}

/** Splits a stream's chunks into lines (a chunk may end part way through one). */
export function lineSplitter(onLine: (line: string) => void): (chunk: string) => void {
  let rest = "";
  return (chunk) => {
    rest += chunk;
    let at: number;
    while ((at = rest.indexOf("\n")) >= 0) {
      onLine(rest.slice(0, at).replace(/\r$/, ""));
      rest = rest.slice(at + 1);
    }
    if (rest.length > MAX_LINE) {
      onLine(rest);
      rest = "";
    }
  };
}

// --- The messages of version 1 ------------------------------------------

export type Theme = "light" | "dark";

export interface InitializeParams {
  api: number;
  app: { name: string; version: string };
  theme: Theme;
  /** The add-on's own folder for files it keeps, the only one it may write
   *  to (it runs sandboxed: cli/sandbox.ts). */
  storage: string;
}

export interface RenderParams {
  language: string;
  source: string;
  theme: Theme;
}

/** A block's drawing: `svg` for the screen, `text` (box-drawing art or
 *  words) for where there is no picture, `error` to say what is wrong with
 *  the source. For exports, when asked (`want`): `link`, a public https
 *  address of the picture, for Markdown that other sites show (GitHub,
 *  GitLab); `png`, the picture as base64 PNG, for Word. */
export interface RenderResult {
  svg?: string;
  text?: string;
  error?: string;
  link?: string;
  png?: string;
}

/** What an export may ask a block's drawing for, besides its SVG. */
export type RenderWant = "link" | "png";

export interface RunParams {
  command: string;
  args: string[];
  /** The document the command is run on, by name; null for none. */
  document: string | null;
}

export interface RunResult {
  message?: string;
}

export interface TextEdit {
  from: number;
  to: number;
  insert: string;
}

export interface ReadResult {
  name: string;
  text: string;
  version: string;
}

export interface EditParams {
  version: string;
  edits: TextEdit[];
}

/** A short name for a version of a text (FNV-1a, 64 bits as two halves). */
export function versionOf(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
  }
  return (a >>> 0).toString(16).padStart(8, "0") + (b >>> 0).toString(16).padStart(8, "0");
}

/** `text` with `edits` made, which are checked: whole numbers inside the
 *  text, `from` ≤ `to`, none overlapping. They may come in any order. */
export function applyEdits(text: string, edits: unknown): string {
  if (!Array.isArray(edits)) throw new RpcError(ERRORS.BAD_PARAMS, "edits must be a list");
  const list = edits.map((e, i) => {
    const o = (typeof e === "object" && e !== null ? e : {}) as Record<string, unknown>;
    const { from, to, insert } = o;
    if (!Number.isInteger(from) || !Number.isInteger(to) || typeof insert !== "string")
      throw new RpcError(ERRORS.BAD_PARAMS, `edit ${i} needs whole-number from and to, and insert text`);
    if ((from as number) < 0 || (to as number) > text.length || (from as number) > (to as number))
      throw new RpcError(ERRORS.BAD_PARAMS, `edit ${i} is outside the text (0 to ${text.length})`);
    return { from: from as number, to: to as number, insert: insert as string };
  });
  list.sort((x, y) => x.from - y.from || x.to - y.to);
  for (let i = 1; i < list.length; i++)
    if (list[i]!.from < list[i - 1]!.to) throw new RpcError(ERRORS.BAD_PARAMS, "edits overlap");
  let out = "";
  let at = 0;
  for (const e of list) {
    out += text.slice(at, e.from) + e.insert;
    at = e.to;
  }
  return out + text.slice(at);
}

/** What the add-on may ask Simplesaurus, and the permission each needs. */
export const NEEDS: Record<string, Permission> = {
  "document/read": "document:read",
  "document/edit": "document:edit",
  "document/insert": "document:edit",
  notify: "notify",
};

/** `handlers` with each one the add-on hasn't the permission for refusing. */
export function allowed(permissions: readonly Permission[], handlers: Record<string, Handler>): Record<string, Handler> {
  const out: Record<string, Handler> = {};
  for (const [method, h] of Object.entries(handlers)) {
    const need = NEEDS[method];
    out[method] =
      need && !permissions.includes(need)
        ? () => {
            throw new RpcError(ERRORS.NOT_ALLOWED, `${method} needs the ${need} permission in addon.json`);
          }
        : h;
  }
  return out;
}

/** The document side of an add-on's requests, over a text that can be read
 *  and replaced: the open document in the app, a file in the command. */
export function documentHandlers(
  doc: { name: () => string | null; read: () => string; write: (text: string) => void },
  notify: (message: string) => void,
  /** The add-on's own block languages, which it may insert as diagrams. */
  ownKinds: readonly string[] = [],
): Record<string, Handler> {
  const open = () => {
    const name = doc.name();
    if (name === null) throw new RpcError(ERRORS.NO_DOCUMENT, "no document is open");
    return name;
  };
  return {
    "document/read": (): ReadResult => {
      const name = open();
      const text = doc.read();
      return { name, text, version: versionOf(text) };
    },
    "document/edit": (params): { version: string } => {
      open();
      const p = (params ?? {}) as Partial<EditParams>;
      const text = doc.read();
      if (p.version !== versionOf(text)) throw new RpcError(ERRORS.STALE, "the document changed since it was read: read it again");
      // A figure whose caption the edit took out goes with it, and the rest
      // are numbered again, as a save in the window does.
      const edited = applyEdits(text, p.edits);
      const next = edited === text ? text : renumberFigures(dropDeletedFigures(text, edited));
      if (next !== text) doc.write(next);
      return { version: versionOf(next) };
    },
    "document/insert": (params): { version: string; keys: Record<string, string>; figures: Record<string, string>; warnings: string[] } => {
      open();
      const p = (params ?? {}) as { version?: unknown; markdown?: unknown; sources?: unknown; diagrams?: unknown; at?: unknown; section?: unknown; after?: unknown; nth?: unknown };
      const text = doc.read();
      if (p.version !== versionOf(text)) throw new RpcError(ERRORS.STALE, "the document changed since it was read: read it again");
      try {
        const r = insertMarkdown(text, p.markdown as string, {
          sources: (p.sources ?? {}) as Record<string, unknown>,
          diagrams: (p.diagrams ?? {}) as Record<string, unknown>,
          at: p.at === undefined || p.at === null ? null : (p.at as number),
          section: typeof p.section === "string" ? p.section : undefined,
          after: typeof p.after === "string" ? p.after : undefined,
          nth: typeof p.nth === "number" ? p.nth : undefined,
          ownKinds,
        });
        doc.write(r.text);
        return { version: versionOf(r.text), keys: r.keys, figures: r.figures, warnings: r.warnings };
      } catch (e) {
        if (e instanceof InsertError) throw new RpcError(ERRORS.BAD_PARAMS, e.message);
        throw e;
      }
    },
    notify: (params): Record<string, never> => {
      const m = (params as { message?: unknown } | null)?.message;
      if (typeof m !== "string" || !m.trim()) throw new RpcError(ERRORS.BAD_PARAMS, "notify needs a message");
      notify(m.trim().slice(0, 300));
      return {};
    },
  };
}
