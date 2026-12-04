// A code block that arrived as ordinary text: a line of ``` (or ```python),
// some lines, and a closing ```, typed or pasted where Markdown wasn't
// read. Saved, the fence is escaped (\`\`\`) and other viewers show the
// backticks too.
//
// Only the opening ``` is underlined, and nothing changes until it is
// clicked: a click offers to make the lines a code block, in the language
// named. So text that only looks like one is left alone, without a prompt
// to dismiss.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import type { Transaction } from "@milkdown/kit/prose/state";
import { showMenu } from "./ui";

export interface TypedFence {
  /** The opening ``` (and its language), to underline. */
  from: number;
  to: number;
  language: string;
  /** The lines between the fences. */
  code: string;
  /** The paragraphs to replace: the document positions around them. */
  start: number;
  end: number;
  /** What stays of the first and last paragraph: the text before the
   *  opening line and after the closing one (offsets in each paragraph). */
  keepBefore: number;
  keepAfter: number;
}

const OPEN = /^```([\p{L}\p{N}_+#.-]*)[ \t]*$/u;
const CLOSE = /^```[ \t]*$/;

interface Line {
  text: string;
  /** Its paragraph (index among the document's top-level nodes) and where it starts and ends in it. */
  para: number;
  from: number;
  to: number;
  /** Its paragraph's position in the document, and the paragraph's size. */
  pos: number;
  size: number;
  /** A picture or other non-text thing is on the line: not code. */
  plain: boolean;
}

/** A paragraph's lines: its text between hard breaks. */
function linesOf(node: PMNode, para: number, pos: number): Line[] {
  const out: Line[] = [];
  let line: Line = { text: "", para, from: 0, to: 0, pos, size: node.content.size, plain: true };
  node.forEach((child, offset) => {
    if (child.type.name === "hardbreak") {
      line.to = offset;
      out.push(line);
      line = { text: "", para, from: offset + child.nodeSize, to: offset + child.nodeSize, pos, size: node.content.size, plain: true };
    } else if (child.isText) line.text += child.text;
    else line.plain = false;
  });
  line.to = node.content.size;
  out.push(line);
  return out;
}

/** Every code block written out as text in the document. */
export function findTypedFences(doc: PMNode): TypedFence[] {
  const found: TypedFence[] = [];
  // Runs of paragraphs one after another: anything else between two
  // fences (a heading, a list, a table) and they aren't one block.
  let run: Line[] = [];
  const close = () => {
    for (let i = 0; i < run.length; i++) {
      const open = run[i];
      const m = open.plain ? OPEN.exec(open.text) : null;
      if (!m) continue;
      const j = run.findIndex((l, k) => k > i && l.plain && CLOSE.test(l.text));
      if (j < 0) break;
      const last = run[j];
      const inner = run.slice(i + 1, j);
      if (!inner.some((l) => l.text.trim()) || inner.some((l) => !l.plain)) {
        i = j;
        continue;
      }
      // A new paragraph was a blank line.
      const code: string[] = [];
      let para = open.para;
      for (const l of inner) {
        if (l.para !== para) code.push("");
        para = l.para;
        code.push(l.text);
      }
      if (last.para !== para) code.push("");
      while (code.length && !code[0].trim()) code.shift();
      while (code.length && !code[code.length - 1].trim()) code.pop();
      found.push({
        from: open.pos + 1 + open.from,
        to: open.pos + 1 + open.to,
        language: m[1].toLowerCase(),
        code: code.join("\n"),
        start: open.pos,
        end: last.pos + last.size + 2,
        keepBefore: open.from,
        keepAfter: last.to,
      });
      i = j;
    }
    run = [];
  };
  let index = 0;
  doc.forEach((node, pos) => {
    if (node.type.name === "paragraph") run.push(...linesOf(node, index, pos));
    else close();
    index++;
  });
  close();
  return found;
}

/** The lines made a code block. What was before the opening line in its
 *  paragraph, and after the closing one in its, stay as paragraphs. */
export function makeCodeBlock(tr: Transaction, f: TypedFence): Transaction {
  const { schema } = tr.doc.type;
  const first = tr.doc.nodeAt(f.start);
  const lastPos = tr.doc.resolve(f.end - 1).before(1);
  const last = tr.doc.nodeAt(lastPos);
  if (!first || !last) return tr;
  const nodes: PMNode[] = [];
  // Without the hard break that ended the line before the fence, or began the one after.
  const before = first.cut(0, Math.max(0, f.keepBefore - 1));
  if (f.keepBefore > 0 && before.content.size) nodes.push(before);
  nodes.push(schema.nodes.code_block.create({ language: f.language }, f.code ? schema.text(f.code) : null));
  const after = last.cut(Math.min(last.content.size, f.keepAfter + 1));
  if (f.keepAfter < last.content.size && after.content.size) nodes.push(after);
  return tr.replaceWith(f.start, f.end, nodes);
}

const key = new PluginKey("typed-fences");

export const typedFences = $prose(
  () =>
    new Plugin({
      key,
      props: {
        decorations(state) {
          const found = findTypedFences(state.doc);
          if (!found.length) return null;
          return DecorationSet.create(
            state.doc,
            found.map((f) => Decoration.inline(f.from, f.to, { class: "typed-fence", title: "This looks like a code block written as text: click to make it one" })),
          );
        },
        handleClick(view, pos, event) {
          if (!view.editable || !(event.target as Element | null)?.closest?.(".typed-fence")) return false;
          const f = findTypedFences(view.state.doc).find((x) => pos >= x.from && pos <= x.to);
          if (!f) return false;
          const lines = f.code.split("\n").length;
          showMenu({ kind: "context" }, { x: event.clientX, y: event.clientY }, [
            {
              label: f.language ? `Make this a ${f.language} code block` : "Make this a code block",
              hint: `${lines} line${lines === 1 ? "" : "s"}`,
              run: () => {
                // Found again: the document may have changed while the menu was open.
                const now = findTypedFences(view.state.doc).find((x) => x.from === f.from && x.code === f.code);
                if (now) view.dispatch(makeCodeBlock(view.state.tr, now).scrollIntoView());
                view.focus();
              },
            },
          ]);
          return true;
        },
      },
    }),
);
