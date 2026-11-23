// @vitest-environment jsdom
// Joining a live room in the organisation's folder (src/org-live.ts), with
// the server and the connection stood in for.
import { describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { Schema } from "@milkdown/kit/prose/model";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async (cmd: string) => (cmd === "org_live" ? { socket: "ws://room", role: "edit" } : null)) }));
vi.mock("../src/settings", () => ({ settings: { shareName: "Ann" } }));

/** A connection that is let in at once, asked to fill the room or given
 *  the room's document. */
const room = { seed: true };
vi.mock("../src/collab", () => ({
  colourFor: () => "#000",
  ShareConnection: class {
    doc = new (Y as typeof import("yjs")).Doc();
    awareness = { setLocalStateField: () => {} };
    constructor(_url: string, onControl: (c: unknown) => void) {
      // A room already filled holds a paragraph.
      if (!room.seed) this.doc.getXmlFragment("prosemirror").insert(0, [new (Y as typeof import("yjs")).XmlElement("paragraph")]);
      setTimeout(() => onControl({ type: "admitted", role: "edit", title: "", id: 1, seed: room.seed }));
    }
    markSynced() {}
    whenSynced() {
      return Promise.resolve();
    }
    close() {}
  },
}));

import { joinOrgDocument } from "../src/org-live";

const schema = new Schema({ nodes: { doc: { content: "paragraph+" }, paragraph: { content: "text*" }, text: {} } });
const docOf = (text: string) => schema.node("doc", null, [schema.node("paragraph", null, [schema.text(text)])]);
const roomText = (d: Y.Doc) => d.getXmlFragment("prosemirror").toString();

describe("filling an empty live room", () => {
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

  it("doesn't sync to join a room someone has already filled", async () => {
    room.seed = false;
    const steps: string[] = [];
    await joinOrgDocument("plan.md", docOf("Mine."), () => {}, async () => {
      steps.push("synced");
      return docOf("Synced.");
    });
    expect(steps).toEqual([]);
  });
});
