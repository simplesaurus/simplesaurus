// Laws of live sharing (src/collab.ts and Yjs under it): rules that hold
// for every order of typing on two computers and every order their messages
// arrive in, where tests/yjs-vectors.test.ts checks one document's bytes.
// Two people in a shared document must end up looking at the same text
// with nothing either typed missing, whoever typed first and however late
// a message was; and a change that arrives must not be sent back, or two
// computers would talk for ever.
//
// The stand-ins: a WebSocket that keeps what is sent until the test hands
// it over, and between the two a relay that passes each message on in the
// order it was sent, as the app's share server does. The host has text
// before the guest joins, as the owner of a file does.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import * as Y from "yjs";
import { ShareConnection } from "../src/collab";
import { RUNS } from "./gen/runs";

// Each case sets up two computers and a relay, so these try half as many
// as the lighter laws.
const runs = Math.max(20, Math.round(RUNS / 2));

type Sent = string | Uint8Array;

/** A socket whose messages wait in `sent` until the test passes them on. */
class Wire {
  static OPEN = 1;
  static made: Wire[] = [];
  readyState = Wire.OPEN;
  binaryType = "";
  onmessage: ((e: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: Sent[] = [];
  /** How many of them were the document (not who is here). */
  documents = 0;
  constructor(readonly url: string) {
    Wire.made.push(this);
  }
  send(data: Sent) {
    this.sent.push(data);
    if (typeof data !== "string" && data[0] === 0) this.documents++;
  }
  close() {}
}

type Step =
  | { do: "type"; who: 0 | 1; at: number }
  | { do: "delete"; who: 0 | 1; at: number; length: number }
  | { do: "deliver"; to: 0 | 1; count: number };

const who = fc.constantFrom<0 | 1>(0, 1);
const step = (deletes: boolean): fc.Arbitrary<Step> =>
  fc.oneof(
    { weight: 4, arbitrary: fc.record({ do: fc.constant("type" as const), who, at: fc.nat({ max: 60 }) }) },
    { weight: deletes ? 2 : 0, arbitrary: fc.record({ do: fc.constant("delete" as const), who, at: fc.nat({ max: 60 }), length: fc.integer({ min: 1, max: 5 }) }) },
    { weight: 4, arbitrary: fc.record({ do: fc.constant("deliver" as const), to: who, count: fc.integer({ min: 1, max: 3 }) }) },
  );

/** Two computers in one shared document, and the relay between them. */
function room(seed: string) {
  Wire.made = [];
  const docs = [new Y.Doc(), new Y.Doc()] as const;
  docs[0].getText("law").insert(0, seed);
  const ends = [new ShareConnection("ws://host", () => {}, docs[0]), new ShareConnection("ws://guest", () => {}, docs[1])] as const;
  const wires = [Wire.made[0], Wire.made[1]] as const;
  const text = (i: 0 | 1) => docs[i].getText("law");
  /** Pass on up to `count` of the messages waiting for `to`, oldest first. */
  const deliver = (to: 0 | 1, count: number) => {
    const from = wires[to === 0 ? 1 : 0];
    for (let n = 0; n < count; n++) {
      const data = from?.sent.shift();
      if (data === undefined) return n;
      wires[to]?.onmessage?.({ data: typeof data === "string" ? data : data.slice().buffer });
    }
    return count;
  };
  /** Everything waiting is passed on, and what that sets off, until it is quiet. */
  const settle = () => {
    for (let rounds = 0; rounds < 50; rounds++) if (deliver(0, 100) + deliver(1, 100) === 0) return true;
    return false;
  };
  // The server lets both in: each asks the other for the document.
  for (const w of wires) w?.onmessage?.({ data: JSON.stringify({ type: "admitted", role: "edit", title: "T", id: 1 }) });
  /** The two computers leave (each keeps a timer for who is here). */
  const leave = () => {
    for (const e of ends) e.awareness.destroy();
    for (const d of docs) d.destroy();
  };
  return { docs, ends, wires, text, deliver, settle, leave };
}

function run(steps: Step[], seed: string) {
  const r = room(seed);
  const typed: string[] = [];
  /** How many changes each side made itself. */
  const own = [0, 0];
  steps.forEach((s, n) => {
    if (s.do === "deliver") return void r.deliver(s.to, s.count);
    const t = r.text(s.who);
    if (s.do === "type") {
      const token = `[${s.who}:${n}]`;
      typed.push(token);
      t.insert(Math.min(s.at, t.length), token);
      own[s.who]!++;
    } else if (t.length) {
      const at = Math.min(s.at, t.length - 1);
      t.delete(at, Math.min(s.length, t.length - at));
      own[s.who]!++;
    }
  });
  return { ...r, typed, own };
}

describe("the laws of a shared document", () => {
  beforeEach(() => vi.stubGlobal("WebSocket", Wire));
  afterEach(() => vi.unstubAllGlobals());

  it("whatever is typed on either side and whenever the messages arrive: once they all have, both sides hold the same text, with the host's text from before the guest joined and everything typed since, each once", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step(false), { maxLength: 30 }), fc.constantFrom("", "Kept from before. "), async (steps, seed) => {
        const r = run(steps, seed);
        expect(r.settle()).toBe(true);
        const [a, b] = [r.text(0).toString(), r.text(1).toString()];
        expect(b).toBe(a);
        // (Something typed in the middle of other words splits them, so
        // the count is of characters: every one there, none twice.)
        const letters = (t: string) => [...t].sort().join("");
        expect(letters(a)).toBe(letters(seed + r.typed.join("")));
        // Both sides hold the document now.
        await Promise.all(r.ends.map((e) => e.whenSynced()));
        r.leave();
      }),
      { numRuns: runs },
    );
  });

  it("with deleting too, both sides still end with the same text, and a change that arrived is never sent back: each side sends its own changes and its two messages on joining, no more", () => {
    fc.assert(
      fc.property(fc.array(step(true), { maxLength: 30 }), fc.constantFrom("", "Kept from before. "), (steps, seed) => {
        const r = run(steps, seed);
        expect(r.settle()).toBe(true);
        expect(r.text(1).toString()).toBe(r.text(0).toString());
        // Asking for the document, and answering the other side's asking.
        r.wires.forEach((w, i) => expect(w?.documents).toBe((r.own[i] ?? 0) + 2));
        r.leave();
      }),
      { numRuns: runs },
    );
  });
});

/** One change to a text: its place as a share of the text's length. */
const edit = fc.record({ at: fc.nat({ max: 100 }), remove: fc.nat({ max: 3 }), add: fc.constantFrom("", "a", "cache ", "é", "🔥", "\n") });

function change(doc: Y.Doc, e: { at: number; remove: number; add: string }) {
  const t = doc.getText("law");
  const at = Math.round((e.at / 100) * t.length);
  doc.transact(() => {
    t.delete(at, Math.min(e.remove, t.length - at));
    t.insert(at, e.add);
  });
}

describe("the laws of Yjs updates, which the window and the relay exchange", () => {
  it("two documents changed apart, then given each other's updates in any order, some twice, hold the same text, and so does a third given all of them as one", () => {
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 8 }), fc.array(edit, { maxLength: 8 }), fc.array(fc.nat({ max: 50 }), { maxLength: 24 }), (mine, theirs, order) => {
        const start = new Y.Doc();
        start.getText("law").insert(0, "The cache is fast.");
        const base = Y.encodeStateAsUpdate(start);
        const sides = [mine, theirs].map((edits) => {
          const doc = new Y.Doc();
          Y.applyUpdate(doc, base);
          const updates: Uint8Array[] = [];
          doc.on("update", (u: Uint8Array) => updates.push(u));
          for (const e of edits) change(doc, e);
          return { doc, updates: [...updates] };
        });
        const [a, b] = sides;
        if (!a || !b) return;
        /** `updates` in the order drawn, some again, then any not yet given. */
        const mixed = (updates: Uint8Array[]) => {
          const picked = updates.length ? order.map((n) => updates[n % updates.length]).filter((u): u is Uint8Array => u !== undefined) : [];
          return [...picked, ...[...updates].reverse()];
        };
        for (const u of mixed(b.updates)) Y.applyUpdate(a.doc, u);
        for (const u of mixed(a.updates)) Y.applyUpdate(b.doc, u);
        const text = a.doc.getText("law").toString();
        expect(b.doc.getText("law").toString()).toBe(text);
        const third = new Y.Doc();
        Y.applyUpdate(third, Y.mergeUpdates([...b.updates, base, ...a.updates]));
        expect(third.getText("law").toString()).toBe(text);
      }),
      { numRuns: runs },
    );
  });
});
