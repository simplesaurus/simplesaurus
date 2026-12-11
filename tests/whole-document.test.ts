import { describe, expect, it } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { EditorState, TextSelection } from "@milkdown/kit/prose/state";
import { deleteAll, followUp, opensMenu } from "../src/whole-document";

const key = (key: string, held: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {}) => ({ key, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...held });
const ctrl = { ctrlKey: true };
const cmd = { metaKey: true };

describe("the key that opens the whole-document menu", () => {
  it("is Ctrl+A, and ⌘A on a Mac", () => {
    expect(opensMenu(key("a", ctrl), false)).toBe(true);
    expect(opensMenu(key("A", ctrl), false)).toBe(true);
    expect(opensMenu(key("a", cmd), true)).toBe(true);
  });
  it("is not Ctrl+A on a Mac (the start of the line), nor A with anything else held", () => {
    expect(opensMenu(key("a", ctrl), true)).toBe(false);
    expect(opensMenu(key("a"), false)).toBe(false);
    expect(opensMenu(key("a", { ...ctrl, shiftKey: true }), false)).toBe(false);
    expect(opensMenu(key("a", { ...ctrl, altKey: true }), false)).toBe(false);
  });
});

describe("a key pressed with the menu open", () => {
  it("does what it did after Select all", () => {
    expect(followUp(key("c", ctrl), false)).toBe("copy");
    expect(followUp(key("x", ctrl), false)).toBe("cut");
    expect(followUp(key("Delete"), false)).toBe("delete");
    expect(followUp(key("Backspace"), false)).toBe("delete");
    expect(followUp(key("a", ctrl), false)).toBe("select");
    expect(followUp(key("c", cmd), true)).toBe("copy");
  });
  it("is left alone otherwise", () => {
    for (const k of [key("c"), key("v", ctrl), key("ArrowDown"), key("Enter"), key("Escape"), key("Delete", ctrl), key("c", ctrl)]) {
      expect(followUp(k, k.key === "c" && k.ctrlKey)).toBe(null);
    }
  });
});

describe("deleting everything", () => {
  const schema = new Schema({
    nodes: { doc: { content: "block+" }, paragraph: { group: "block", content: "text*", toDOM: () => ["p", 0] }, text: {} },
  });
  const doc = schema.node("doc", null, [schema.node("paragraph", null, schema.text("One")), schema.node("paragraph", null, schema.text("Two"))]);
  const state = EditorState.create({ doc, selection: TextSelection.create(doc, 7) });

  it("leaves one empty paragraph with the cursor in it, in one step back", () => {
    const tr = deleteAll(state);
    expect(tr.doc.childCount).toBe(1);
    expect(tr.doc.textContent).toBe("");
    expect(tr.selection.empty).toBe(true);
    expect(tr.selection.from).toBe(1);
    expect(tr.steps.length).toBe(1);
  });
});
