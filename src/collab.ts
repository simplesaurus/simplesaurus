// Live sharing: one shared document (Yjs) per shared room, kept in step over
// the app's share server (src-tauri/src/share.rs).
//
// The same connection serves the host (Simplesaurus, which owns the file) and
// guests (a browser that opened a share link). Binary messages are the Yjs
// protocol in y-websocket framing (0 = sync, 1 = awareness); text messages
// are the server's control messages (waiting, admitted, request, peers…).

import * as Y from "yjs";
import * as syncProtocol from "y-protocols/sync";
import * as awarenessProtocol from "y-protocols/awareness";
import * as encoding from "lib0/encoding";
import * as decoding from "lib0/decoding";
import { ySyncPluginKey } from "y-prosemirror";
import type { Transaction } from "@milkdown/kit/prose/state";

export type Role = "host" | "edit" | "suggest" | "view";

export type Person = { id: number; name: string; role: Role; admitted: boolean };

export type Control =
  | { type: "waiting"; code: string }
  | { type: "admitted"; role: Role; title: string; id: number; pass?: string | null; kept?: boolean; session?: string; seed?: boolean; empty?: boolean | null }
  | { type: "seed" }
  | { type: "full" }
  | { type: "removed" }
  | { type: "ended" }
  | { type: "admit-result"; code: string; ok: boolean; name?: string; role?: Role }
  | { type: "peers"; people: Person[] };

/** A change that came from someone else (applied by the Yjs binding).
 *  Plugins that rewrite the document by themselves (figure numbers, diagram
 *  hashes, suggestions) leave these alone: the person who made the change
 *  already did that, and doing it again on every computer would repeat it. */
export function isRemote(tr: Transaction): boolean {
  return !!tr.getMeta(ySyncPluginKey)?.isChangeOrigin;
}

const COLOURS = ["#1a73e8", "#d93025", "#188038", "#e37400", "#9334e6", "#007b83", "#c5221f", "#b06000"];
export const colourFor = (n: number) => COLOURS[Math.abs(n) % COLOURS.length];

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;

export class ShareConnection {
  readonly doc: Y.Doc;
  readonly awareness: awarenessProtocol.Awareness;
  private ws: WebSocket;
  private synced = false;
  private onSynced: (() => void)[] = [];
  closed = false;

  constructor(url: string, private onControl: (c: Control) => void, doc = new Y.Doc()) {
    this.doc = doc;
    this.awareness = new awarenessProtocol.Awareness(doc);
    this.ws = new WebSocket(url);
    this.ws.binaryType = "arraybuffer";
    this.ws.onmessage = (e) => {
      if (typeof e.data === "string") {
        const c = JSON.parse(e.data) as Control;
        if (c.type === "admitted") this.start();
        this.onControl(c);
      } else this.receive(new Uint8Array(e.data));
    };
    this.ws.onclose = () => {
      if (this.closed) return;
      this.closed = true;
      this.onControl({ type: "ended" });
    };
    doc.on("update", (update: Uint8Array, origin: unknown) => {
      if (origin === this) return;
      const e = encoding.createEncoder();
      encoding.writeVarUint(e, MSG_SYNC);
      syncProtocol.writeUpdate(e, update);
      this.send(encoding.toUint8Array(e));
    });
    this.awareness.on("update", ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
      if (origin === this) return;
      this.sendAwareness([...added, ...updated, ...removed]);
    });
  }

  /** Resolves once this side holds the shared document (immediately for the host). */
  whenSynced(): Promise<void> {
    return this.synced ? Promise.resolve() : new Promise((r) => this.onSynced.push(r));
  }

  markSynced() {
    if (this.synced) return;
    this.synced = true;
    for (const f of this.onSynced.splice(0)) f();
  }

  sendControl(v: object) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(v));
  }

  close() {
    this.closed = true;
    awarenessProtocol.removeAwarenessStates(this.awareness, [this.doc.clientID], "close");
    this.ws.close();
  }

  private send(bytes: Uint8Array) {
    if (this.ws.readyState === WebSocket.OPEN) this.ws.send(bytes);
  }

  private sendAwareness(clients: number[]) {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_AWARENESS);
    encoding.writeVarUint8Array(e, awarenessProtocol.encodeAwarenessUpdate(this.awareness, clients));
    this.send(encoding.toUint8Array(e));
  }

  /** Let in: ask the others for the document, and say who we are. */
  private start() {
    const e = encoding.createEncoder();
    encoding.writeVarUint(e, MSG_SYNC);
    syncProtocol.writeSyncStep1(e, this.doc);
    this.send(encoding.toUint8Array(e));
    if (this.awareness.getLocalState()) this.sendAwareness([this.doc.clientID]);
  }

  private receive(data: Uint8Array) {
    const d = decoding.createDecoder(data);
    const kind = decoding.readVarUint(d);
    if (kind === MSG_SYNC) {
      const reply = encoding.createEncoder();
      encoding.writeVarUint(reply, MSG_SYNC);
      const step = syncProtocol.readSyncMessage(d, reply, this.doc, this);
      // Someone new asked for the document: the answer (step 2) is in
      // `reply`; tell them who is here too.
      if (step === syncProtocol.messageYjsSyncStep1) {
        this.send(encoding.toUint8Array(reply));
        if (this.awareness.getLocalState()) this.sendAwareness([this.doc.clientID]);
      }
      if (step === syncProtocol.messageYjsSyncStep2) this.markSynced();
    } else if (kind === MSG_AWARENESS) {
      awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(d), this);
    }
  }
}
