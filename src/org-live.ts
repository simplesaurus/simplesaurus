// Live editing in the organisation's shared folder: a document there that
// several members have open is one shared document (Yjs), kept in step
// through a room on the server (server/src/main.rs `org_live`, relay
// `open_members`). Everyone is an equal; each app saves its own copy of the
// file, which then syncs as usual. The first person into an empty room fills
// it from their copy; anyone after takes the room's document.

import { invoke } from "@tauri-apps/api/core";
import * as Y from "yjs";
import { prosemirrorToYDoc } from "y-prosemirror";
import type { Node } from "@milkdown/kit/prose/model";
import { ShareConnection, colourFor, type Control } from "./collab";
import { settings } from "./settings";

/** A promise, or an error after `ms`. */
function within<T>(p: Promise<T>, ms: number, why: string): Promise<T> {
  return Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error(why)), ms))]);
}

/** Whether the room has no document yet (only ever so for a viewer's
 *  connection: see joinOrgDocument). */
export function roomIsEmpty(conn: ShareConnection): boolean {
  return conn.doc.getXmlFragment("prosemirror").length === 0;
}

/** Resolves once the room's document has arrived. */
export function whenFilled(conn: ShareConnection): Promise<void> {
  return new Promise((done) => {
    const check = () => {
      if (roomIsEmpty(conn)) return;
      conn.doc.off("update", check);
      done();
    };
    conn.doc.on("update", check);
    check();
  });
}

/** Join the room for document `path` (inside the organisation's folder),
 *  whose content here is `current`. `ended` is called if the room closes
 *  under us (an admin closed it, the server restarted). `fresh`, when this
 *  computer is to fill an empty room, brings the folder up to date first
 *  and gives the document to fill it from, so the room never starts from a
 *  copy older than one already synced. Someone let in while another fills
 *  the room waits for it (filling it too would double the text), and fills
 *  it if asked because the other left first. A viewer never fills it: its
 *  connection comes back at once, and may have no document yet (roomIsEmpty;
 *  whenFilled). Fails when the server can't be reached: the document is
 *  then edited as a copy, and syncs later. */
export async function joinOrgDocument(path: string, current: Node, ended: () => void, fresh?: () => Promise<Node>): Promise<ShareConnection> {
  const live = await invoke<{ socket: string; role: string }>("org_live", { path });
  const name = settings.shareName || "Someone";
  const mayChange = live.role !== "view";
  let admitted!: (c: Extract<Control, { type: "admitted" }>) => void;
  const admittedNow = new Promise<Extract<Control, { type: "admitted" }>>((r) => (admitted = r));
  let askedToSeed!: () => void;
  const seedAsked = new Promise<"seed">((r) => (askedToSeed = () => r("seed")));
  let joined = false;
  const conn = new ShareConnection(`${live.socket}?name=${encodeURIComponent(name)}`, (c) => {
    if (c.type === "admitted") admitted(c);
    else if (c.type === "seed") askedToSeed();
    else if ((c.type === "ended" || c.type === "removed") && joined) ended();
  });
  conn.awareness.setLocalStateField("user", { name, color: colourFor(conn.doc.clientID), role: live.role });
  try {
    const a = await within(admittedNow, 5000, "The server didn't answer.");
    const seed = async () => {
      // Brought up to date first; a server too slow to answer for that
      // leaves the room to be filled from what's here.
      const from = fresh ? await within(fresh(), 3000, "").catch(() => current) : current;
      Y.applyUpdate(conn.doc, Y.encodeStateAsUpdate(prosemirrorToYDoc(from, "prosemirror")));
      conn.markSynced();
    };
    if (a.seed) await seed();
    else if (a.empty === true) {
      // Someone else is filling it (or, for a viewer, will when they
      // come): wait for it, or fill it if they leave first.
      if (mayChange) {
        const r = await within(Promise.race([whenFilled(conn).then(() => "filled" as const), seedAsked]), 10000, "The document wasn't filled in time.");
        if (r === "seed") await seed();
      }
    } else if (a.empty === false) {
      // The room's document, from the server.
      await within(conn.whenSynced(), 4000, "The server didn't send the document.");
      if (roomIsEmpty(conn) && mayChange) await within(whenFilled(conn), 4000, "The server didn't send the document.");
    } else {
      // An older server, which doesn't say: the room's document from the
      // server or whoever is in it; one that turns out empty (its filler
      // left first) is filled from here, but never by a viewer.
      const synced = await within(conn.whenSynced(), 4000, "").then(
        () => true,
        () => false,
      );
      if ((!synced || roomIsEmpty(conn)) && mayChange) await seed();
    }
    // Dropped while the room was being filled or its document awaited (a
    // slow sync is when a server is restarting): not a room joined. The
    // caller tries again, as for any refused join.
    if (conn.closed) throw new Error("The connection dropped.");
    joined = true;
    return conn;
  } catch (e) {
    conn.close();
    throw e;
  }
}

/** After joining a room: what this copy's text is merged with the room's
 *  from, if anything. `ours` is this copy's text just before it took the
 *  room's document, `shared` the room's, `left` the room's text when the
 *  connection dropped (a rejoin), `filled` the text this app filled the
 *  room with (null when it was full already).
 *  - "nothing": the two texts are the same.
 *  - "filled": this app filled the room, and something was typed here
 *    between filling it and taking its document (a new document, typed in
 *    at once): merged from the text it was filled with. (Not from the
 *    server's or the text the document opened with: the sync before filling
 *    moved on from those, and merging them back in would undo a
 *    colleague's change.)
 *  - "left": what was typed while out, merged from the room's text then.
 *  - "server": edits made offline, merged from what the server last had. */
export function baseOnJoin(o: { filled: string | null; ours: string; shared: string; left: string | null }): "nothing" | "filled" | "left" | "server" {
  if (o.shared === o.ours) return "nothing";
  if (o.filled !== null) return o.filled === o.ours ? "nothing" : "filled";
  return o.left !== null ? "left" : "server";
}

/** A document open live in the organisation's `folder` was renamed from
 *  `before` to `after` (library ids: a new title renames the file): the
 *  server is told, so people opening it under its new name join the same
 *  room. Every app in the room saves the rename, so several say it. */
export async function followRename(folder: string, before: string, after: string): Promise<void> {
  const inner = (id: string) => (id.startsWith(`${folder}/`) ? id.slice(folder.length + 1) : null);
  const [from, to] = [inner(before), inner(after)];
  if (from === null || to === null || from === to) return;
  await invoke("org_live_rename", { from, to });
}

/** How long to wait before each try to join a live document's room again:
 *  longer each time, then once a minute. */
export const REJOIN_MS = [2000, 5000, 15000, 60000];

/** Keep the open document in its room: `join` now, and after a refused or
 *  dropped connection, again after a growing wait, until `stop` (the
 *  document closed). `join` resolves true once in, and calls the `dropped`
 *  it is given if that connection ends; false or an error when it couldn't
 *  join. `waiting` is told before each wait. */
export function stayLive(join: (dropped: () => void) => Promise<boolean>, waiting: (ms: number) => void, delays = REJOIN_MS): { first: Promise<boolean>; stop: () => void } {
  let stopped = false;
  let tries = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const again = () => {
    if (stopped) return;
    const ms = delays[Math.min(tries++, delays.length - 1)];
    waiting(ms);
    timer = setTimeout(() => void attempt(), ms);
  };
  const attempt = async (): Promise<boolean> => {
    let once = false;
    const dropped = () => {
      if (once) return;
      once = true;
      again();
    };
    const ok = await join(dropped).catch(() => false);
    if (ok) tries = 0;
    else dropped();
    return ok;
  };
  return {
    first: attempt(),
    stop: () => {
      stopped = true;
      clearTimeout(timer);
    },
  };
}
