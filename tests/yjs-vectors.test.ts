// yjs (the window's live editing) and yrs (the relay that keeps a room's
// document, relay/src/keep.rs) must agree on Yjs's update format. Both read
// tests/yjs-vectors.json: this makes the window's side of it (an update for a
// small document as y-prosemirror writes it, a later change, the state
// between them, and the document's text) and reads back the update yrs
// merged them into; `cargo test` in relay/ feeds the window's updates through
// the relay and writes that merged update.
//
// After updating yjs, y-prosemirror or yrs: run both. If the window's updates
// changed, write them again with SIMPLESAURUS_WRITE_VECTORS=1 here, then the
// merged one with SIMPLESAURUS_WRITE_VECTORS=1 in relay/, and run both again.
import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as Y from "yjs";
import { prosemirrorToYXmlFragment } from "y-prosemirror";
import { Schema } from "@milkdown/kit/prose/model";

const FILE = new URL("./yjs-vectors.json", import.meta.url);

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    heading: { content: "text*", group: "block", attrs: { level: { default: 1 } } },
    paragraph: { content: "text*", group: "block" },
    text: {},
  },
  marks: { strong: {} },
});

/** The window's side: updates as live editing sends them. */
function windowSide() {
  const doc = new Y.Doc();
  doc.clientID = 1; // fixed, so the bytes are the same every time
  const fragment = doc.getXmlFragment("prosemirror");
  const pm = schema.node("doc", null, [
    schema.node("heading", { level: 2 }, [schema.text("Plan")]),
    schema.node("paragraph", null, [schema.text("Hello, "), schema.text("world", [schema.mark("strong")])]),
  ]);
  prosemirrorToYXmlFragment(pm, fragment);
  const first = Y.encodeStateAsUpdate(doc);
  const between = Y.encodeStateVector(doc);
  // A later change: a word typed at the end of the paragraph.
  const para = fragment.get(1) as Y.XmlElement;
  const text = para.get(0) as Y.XmlText;
  text.insert(text.length, " again", { strong: null });
  const second = Y.encodeStateAsUpdate(doc, between);
  return { first: [...first], second: [...second], stateVector: [...between], text: fragment.toString() };
}

const read = () => JSON.parse(fs.readFileSync(FILE, "utf8")) as ReturnType<typeof windowSide> & { merged: number[] };

describe("yjs and yrs agree on the update format", () => {
  it("the window's updates are the ones in the vector file", () => {
    const made = windowSide();
    if (process.env.SIMPLESAURUS_WRITE_VECTORS) {
      const old = fs.existsSync(FILE) ? read() : { merged: [] };
      fs.writeFileSync(FILE, JSON.stringify({ ...made, merged: old.merged }) + "\n");
    }
    const v = read();
    expect(v.text).toBe("<heading level=\"2\">Plan</heading><paragraph>Hello, <strong>world</strong> again</paragraph>");
    expect({ first: v.first, second: v.second, stateVector: v.stateVector, text: v.text }).toEqual(made);
  });

  it("reads the document yrs merged them into", () => {
    const v = read();
    expect(v.merged.length).toBeGreaterThan(0);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, Uint8Array.from(v.merged));
    expect(doc.getXmlFragment("prosemirror").toString()).toBe(v.text);
  });
});
