// @vitest-environment jsdom
// Joining a live room in the organisation's folder (src/org-live.ts), with
// the server and the connection stood in for.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { Schema } from "@milkdown/kit/prose/model";

/** The member's role in the organisation, as the server gives it. */
const me = { role: "edit" };
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (cmd: string) => (cmd === "org_live" ? { socket: "ws://room", role: me.role } : null)) }));
vi.mock("../src/settings", () => ({ settings: { shareName: "Ann" } }));

/** A connection that is let in at once, asked to fill the room or given
 *  the room's document. `empty`: what the server says of the room (an
 *  older server says nothing). `filledBy`: the room is filled by someone
 *  else after this many milliseconds. */
const room: { seed: boolean; empty?: boolean; filledBy?: number } = { seed: true };
/** The last connection's control messages, to send it more. */
let control: (c: unknown) => void = () => {};
/** The last connection made. */
let last: { closed: boolean };
const paragraph = (d: Y.Doc, text: string) => {
  const p = new Y.XmlElement("paragraph");
  p.insert(0, [new Y.XmlText(text)]);
  d.getXmlFragment("prosemirror").insert(0, [p]);
};
vi.mock("../src/collab", () => ({
  colourFor: () => "#000",
  ShareConnection: class {
    doc = new (Y as typeof import("yjs")).Doc();
    closed = false;
    awareness = { setLocalStateField: () => {} };
    constructor(_url: string, onControl: (c: unknown) => void) {
      control = onControl;
      last = this;
      // A room already filled holds a paragraph.
      if (!room.seed && room.empty !== true && room.filledBy === undefined) paragraph(this.doc, "The room's.");
      if (room.filledBy !== undefined) setTimeout(() => paragraph(this.doc, "The room's."), room.filledBy);
      setTimeout(() => onControl({ type: "admitted", role: me.role, title: "", id: 1, seed: room.seed, ...(room.empty === undefined ? {} : { empty: room.empty }) }));
    }
    markSynced() {}
    whenSynced() {
      return Promise.resolve();
    }
    close() {}
  },
}));

import { REJOIN_MS, baseOnJoin, followRename, joinOrgDocument, roomIsEmpty, stayLive } from "../src/org-live";
import { invoke } from "@tauri-apps/api/core";

const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} } });
const docOf = (text: string) => schema.node("doc", null, [schema.node("paragraph", null, [schema.text(text)])]);
const roomText = (d: Y.Doc) => d.getXmlFragment("prosemirror").toString();

describe("what a join merges this copy from", () => {
  it("the one who filled the room merges nothing back: the sync before filling brought a colleague's change in, and the room is already that text", () => {
    // Opened with "T0"; the sync before filling made the editor and the room "T1".
    expect(baseOnJoin({ filled: "T1", ours: "T1", shared: "T1", left: null })).toBe("nothing");
    // Even if the two texts differ in form, what filled the room is this copy.
    expect(baseOnJoin({ filled: "T1", ours: "T1", shared: "T1\n", left: null })).toBe("nothing");
  });

  it("what is typed between filling the room and taking its document is merged from the text it was filled with", () => {
    // A new document, typed in at once: the room was filled when it was empty.
    expect(baseOnJoin({ filled: "", ours: "Typed at once.", shared: "", left: null })).toBe("filled");
    expect(baseOnJoin({ filled: "T1", ours: "T1 and more.", shared: "T1\n", left: null })).toBe("filled");
  });

  it("a copy that already says what the room says merges nothing", () => {
    expect(baseOnJoin({ filled: null, ours: "Same.", shared: "Same.", left: null })).toBe("nothing");
  });

  it("a copy that differs from the room is merged from what the server last had", () => {
    expect(baseOnJoin({ filled: null, ours: "Mine, offline.", shared: "The room's.", left: null })).toBe("server");
  });

  it("back after a dropped connection: merged from the room's text when it dropped", () => {
    expect(baseOnJoin({ filled: null, ours: "Typed meanwhile.", shared: "The room's.", left: "When it dropped." })).toBe("left");
  });
});

describe("filling an empty live room", () => {
  beforeEach(() => {
    me.role = "edit";
    room.empty = undefined;
    room.filledBy = undefined;
  });

  it("brings the folder up to date first, and fills the room from that", async () => {
    room.seed = true;
    const steps: string[] = [];
    const conn = await joinOrgDocument("plan.md", docOf("What this computer had."), () => {}, async () => {
      steps.push("synced");
      return docOf("What a colleague synced since.");
    });
    expect(steps).toEqual(["synced"]);
    expect(roomText(conn.doc)).toContain("What a colleague synced since.");
    expect(roomText(conn.doc)).not.toContain("What this computer had.");
  });

  it("a connection that drops while the room is being filled isn't taken for a room joined", async () => {
    room.seed = true;
    let conn: { closed: boolean } | undefined;
    const joining = joinOrgDocument("plan.md", docOf("Mine."), () => {}, async () => {
      // (The server restarted, or the network went, while the folder synced.)
      last.closed = true;
      return docOf("Synced.");
    }).then((c) => (conn = c));
    await expect(joining).rejects.toThrow();
    expect(conn).toBeUndefined();
  });

  it("doesn't sync to join a room someone has already filled", async () => {
    room.seed = false;
    const steps: string[] = [];
    await joinOrgDocument("plan.md", docOf("Mine."), () => {}, async () => {
      steps.push("synced");
      return docOf("Synced.");
    });
    expect(steps).toEqual([]);
  });

  it("a viewer first in neither fills the room nor waits: its own copy never goes into the shared document", async () => {
    me.role = "view";
    room.seed = false;
    room.empty = true;
    const fresh = vi.fn(async () => docOf("Synced."));
    const conn = await joinOrgDocument("plan.md", docOf("The viewer's copy."), () => {}, fresh);
    expect(fresh).not.toHaveBeenCalled();
    expect(roomText(conn.doc)).toBe("");
    expect(roomIsEmpty(conn)).toBe(true);
  });

  it("a viewer on an older server, finding the room empty, doesn't fill it either", async () => {
    me.role = "view";
    room.seed = false;
    room.empty = undefined;
    room.filledBy = 50_000;
    const conn = await joinOrgDocument("plan.md", docOf("The viewer's copy."), () => {});
    expect(roomText(conn.doc)).not.toContain("The viewer's copy.");
  });

  it("an editor let in while someone else fills the room waits for it, and doesn't fill it a second time", async () => {
    room.seed = false;
    room.empty = true;
    room.filledBy = 20;
    const conn = await joinOrgDocument("plan.md", docOf("Mine."), () => {}, async () => docOf("Mine, synced."));
    expect(roomText(conn.doc)).toContain("The room's.");
    expect(roomText(conn.doc)).not.toContain("Mine");
  });

  it("an editor waiting is asked to fill the room when the one filling it leaves first", async () => {
    room.seed = false;
    room.empty = true;
    const joined = joinOrgDocument("plan.md", docOf("Mine."), () => {}, async () => docOf("Mine, synced."));
    await new Promise((r) => setTimeout(r, 20));
    control({ type: "seed" });
    const conn = await joined;
    expect(roomText(conn.doc)).toContain("Mine, synced.");
  });
});

describe("a live document given a new title", () => {
  it("tells the server its new name inside the organisation's folder, so its room follows it", async () => {
    vi.mocked(invoke).mockClear();
    await followRename("Acme", "Acme/notes/plan.md", "Acme/notes/budget.md");
    expect(vi.mocked(invoke).mock.calls).toEqual([["org_live_rename", { from: "notes/plan.md", to: "notes/budget.md" }]]);
    // Not a document in the folder: nothing to say.
    vi.mocked(invoke).mockClear();
    await followRename("Acme", "plan.md", "budget.md");
    expect(vi.mocked(invoke)).not.toHaveBeenCalled();
  });
});

describe("staying in a live document's room", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("joins again after the connection drops, and after a refused join, waiting longer each time", async () => {
    let dropped = () => {};
    const outcomes = [true, false, false, true];
    const join = vi.fn(async (d: () => void) => {
      dropped = d;
      const ok = outcomes.shift()!;
      if (!ok) throw new Error("The server didn't answer.");
      return ok;
    });
    const waits: number[] = [];
    const live = stayLive(join, (ms) => waits.push(ms));
    expect(await live.first).toBe(true);
    expect(join).toHaveBeenCalledTimes(1);
    // The connection drops (the Wi-Fi went, or the room closed): told
    // twice, as a closed room says so and then closes the socket.
    dropped();
    dropped();
    await vi.advanceTimersByTimeAsync(REJOIN_MS[0]);
    expect(join).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(REJOIN_MS[1]);
    expect(join).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(REJOIN_MS[2]);
    expect(join).toHaveBeenCalledTimes(4);
    expect(waits).toEqual(REJOIN_MS.slice(0, 3));
    live.stop();
  });

  it("stops trying once the document is closed", async () => {
    const join = vi.fn(async () => false);
    const live = stayLive(join, () => {});
    await live.first;
    live.stop();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(join).toHaveBeenCalledTimes(1);
  });
});
