// @vitest-environment jsdom
// The find bar's matches inside code blocks (src/code-find.ts): a code
// block is a CodeMirror editor, so its matches are given to it as its own
// marks.
import { describe, expect, it } from "vitest";
import { Schema } from "@milkdown/kit/prose/model";
import { EditorView as CodeView } from "@codemirror/view";
import { EditorState } from "@codemirror/state";
import { codeFindMarks, setCodeFindMarks } from "../src/code-find";
import { findAll } from "../src/find-replace";

const schema = new Schema({
  nodes: {
    doc: { content: "block+" },
    paragraph: { group: "block", content: "text*" },
    blockquote: { group: "block", content: "block+" },
    code_block: { group: "block", content: "text*", code: true, attrs: { language: { default: "" } } },
    text: {},
  },
});
const p = (t: string) => schema.node("paragraph", null, t ? [schema.text(t)] : []);
const code = (t: string) => schema.node("code_block", null, [schema.text(t)]);
const plain = { caseSensitive: false, wholeWord: false, regex: false, fuzzy: false };

describe("matches in code blocks", () => {
  // "A zebra." | "const zebra = zebra;" | > "zebra"
  const doc = schema.node("doc", null, [p("A zebra."), code("const zebra = zebra;"), schema.node("blockquote", null, [code("zebra")])]);
  const all = findAll(doc, "zebra", plain);

  it("are found with the rest", () => {
    expect(all).toHaveLength(4);
  });

  it("aren't looked for in a drawing made by hand, where Replace would move the pen", () => {
    const ink = (language: string) => schema.node("doc", null, [p("A black cat."), schema.node("code_block", { language }, [schema.text("⢀⡜\n── source ──\npen black 5: 1,2 3,4")]), p("Black.")]);
    expect(findAll(ink("drawing"), "black", plain)).toHaveLength(2);
    expect(findAll(ink("drawing"), "4", plain)).toHaveLength(0);
    expect(findAll(ink("flow"), "black", plain)).toHaveLength(3);
  });

  it("are given to their block by their place in its text, with the current one marked", () => {
    const marks = codeFindMarks(doc, all, 2);
    const firstCode = doc.child(0).nodeSize;
    expect([...marks.keys()]).toEqual([firstCode, firstCode + doc.child(1).nodeSize + 1]);
    expect(marks.get(firstCode)).toEqual([
      { from: 6, to: 11, current: false },
      { from: 14, to: 19, current: true },
    ]);
    expect(marks.get(firstCode + doc.child(1).nodeSize + 1)).toEqual([{ from: 0, to: 5, current: false }]);
  });

  it("leave out matches in ordinary text", () => {
    expect(codeFindMarks(schema.node("doc", null, [p("zebra")]), findAll(schema.node("doc", null, [p("zebra")]), "zebra", plain), 0).size).toBe(0);
  });
});

describe("a code block's editor", () => {
  const editor = (text: string) => new CodeView({ state: EditorState.create({ doc: text }), parent: document.body });
  const marked = (cm: CodeView) => [...cm.contentDOM.querySelectorAll(".find-match")].map((e) => [e.textContent, e.classList.contains("find-current")]);

  it("draws the matches it is given, and none once they are taken away", () => {
    const cm = editor("const zebra = zebra;");
    setCodeFindMarks(cm, [
      { from: 6, to: 11, current: false },
      { from: 14, to: 19, current: true },
    ]);
    expect(marked(cm)).toEqual([
      ["zebra", false],
      ["zebra", true],
    ]);
    setCodeFindMarks(cm, []);
    expect(marked(cm)).toEqual([]);
    cm.destroy();
  });

  it("leaves out a match past the end of its text", () => {
    const cm = editor("zeb");
    setCodeFindMarks(cm, [{ from: 0, to: 5, current: false }]);
    expect(marked(cm)).toEqual([]);
    cm.destroy();
  });
});
