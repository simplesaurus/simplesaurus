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

/** Join the room for document `path` (inside the organisation's folder),
 *  whose content here is `current`. `ended` is called if the room closes
 *  under us (an admin closed it, the server restarted). `fresh`, when this
 *  computer is to fill an empty room, brings the folder up to date first
 *  and gives the document to fill it from, so the room never starts from a
 *  copy older than one already synced. Fails when the server can't be
 *  reached: the document is then edited as a copy, and syncs later. */
export async function joinOrgDocument(path: string, current: Node, ended: () => void, fresh?: () => Promise<Node>): Promise<ShareConnection> {
  const live = await invoke<{ socket: string; role: string }>("org_live", { path });
  const name = settings.shareName || "Someone";
  let admitted!: (c: Extract<Control, { type: "admitted" }>) => void;
  const admittedNow = new Promise<Extract<Control, { type: "admitted" }>>((r) => (admitted = r));
  let joined = false;
  const conn = new ShareConnection(`${live.socket}?name=${encodeURIComponent(name)}`, (c) => {
    if (c.type === "admitted") admitted(c);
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
    else {
      // The room's document, from the server or whoever is in it; one that
      // turns out empty (its filler left first) is filled from here.
      const synced = await within(conn.whenSynced(), 4000, "").then(
        () => true,
        () => false,
      );
      if (!synced || conn.doc.getXmlFragment("prosemirror").length === 0) await seed();
    }
    joined = true;
    return conn;
  } catch (e) {
    conn.close();
    throw e;
  }
}
