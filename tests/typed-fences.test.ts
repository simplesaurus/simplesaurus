// A code block written out as text (src/typed-fences.ts): found, and made
// a real one, leaving what is around it.
import { describe, expect, it, vi } from "vitest";
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
import { Schema, type Node as PMNode } from "@milkdown/kit/prose/model";
import { EditorState } from "@milkdown/kit/prose/state";
import { findTypedFences, makeCodeBlock } from "../src/typed-fences";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "inline*" },
    heading: { group: "block", content: "inline*" },
    code_block: { group: "block", content: "text*", attrs: { language: { default: "" } }, code: true },
    hardbreak: { group: "inline", inline: true },
    image: { group: "inline", inline: true },
    text: { group: "inline" },
  },
});
const br = () => schema.nodes.hardbreak.create();
/** A paragraph from its lines (hard breaks between). */
const p = (...lines: string[]) => schema.nodes.paragraph.create(null, lines.flatMap((l, i) => [...(i ? [br()] : []), ...(l ? [schema.text(l)] : [])]));
const doc = (...blocks: PMNode[]) => schema.nodes.doc.create(null, blocks);
/** The document as text, to compare: [language] before a code block's text. */
const shape = (d: PMNode) => {
  const out: string[] = [];
  d.forEach((n) => out.push(n.type.name === "code_block" ? `[${n.attrs.language}]${n.textContent}` : n.textBetween(0, n.content.size, "", "⏎")));
  return out;
};
const convert = (d: PMNode, n = 0) => makeCodeBlock(EditorState.create({ doc: d }).tr, findTypedFences(d)[n]).doc;

describe("a code block written as text", () => {
  // As it was pasted: the fence after a line of its paragraph, the code in
  // the next paragraph, the closing fence in a third.
  const PASTED = doc(p("dif block test", "```python"), p('a = "it should be a code block"', "# a comment"), p("```"));

  it("is found across paragraphs, and only its opening fence is marked", () => {
    const [f, ...more] = findTypedFences(PASTED);
    expect(more).toEqual([]);
    expect(PASTED.textBetween(f.from, f.to)).toBe("```python");
    expect(f.language).toBe("python");
    expect(f.code).toBe('a = "it should be a code block"\n# a comment');
  });

  it("becomes a code block in its language, and the line before it stays a paragraph", () => {
    expect(shape(convert(PASTED))).toEqual(["dif block test", '[python]a = "it should be a code block"\n# a comment']);
  });

  it("in one paragraph, keeps the text on both sides", () => {
    const d = doc(p("Before", "```", "x = 1", "", "y = 2", "```", "After"), p("Later."));
    expect(findTypedFences(d)[0].code).toBe("x = 1\n\ny = 2");
    expect(shape(convert(d))).toEqual(["Before", "[]x = 1\n\ny = 2", "After", "Later."]);
  });

  it("takes a new paragraph in the code as a blank line", () => {
    const d = doc(p("```js"), p("let a;"), p("let b;"), p("```"));
    expect(shape(convert(d))).toEqual(["[js]let a;\n\nlet b;"]);
  });

  it("finds each of several, and converts one without touching the other", () => {
    const d = doc(p("```"), p("one"), p("```"), p("Between."), p("```sh"), p("two"), p("```"));
    expect(findTypedFences(d).map((f) => [f.language, f.code])).toEqual([["", "one"], ["sh", "two"]]);
    expect(shape(convert(d, 1))).toEqual(["```", "one", "```", "Between.", "[sh]two"]);
  });

  it("isn't found without a closing fence, with nothing inside, across a heading, or in a sentence", () => {
    expect(findTypedFences(doc(p("```python"), p("x = 1")))).toEqual([]);
    expect(findTypedFences(doc(p("```"), p("```")))).toEqual([]);
    expect(findTypedFences(doc(p("```"), p("x"), schema.nodes.heading.create(null, schema.text("H")), p("```")))).toEqual([]);
    expect(findTypedFences(doc(p("Use ``` to start a block"), p("x"), p("and ``` to end it")))).toEqual([]);
    // A picture among the lines: not code.
    const pic = schema.nodes.paragraph.create(null, [schema.text("see "), schema.nodes.image.create()]);
    expect(findTypedFences(doc(p("```"), pic, p("```")))).toEqual([]);
  });
});
