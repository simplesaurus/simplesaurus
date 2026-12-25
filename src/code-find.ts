// The find bar's matches inside code blocks and diagrams' sources
// (find-replace.ts).
//
// A code block is a CodeMirror editor, which owns its lines: the document's
// own marks for matches (ProseMirror decorations) aren't drawn in it. Each
// block's matches are given to its editor instead, as CodeMirror's own
// decorations, as code-pages.ts does with page breaks. Crepe makes a block's
// editor only while the block is near the window, so the find bar gives
// them again as the page scrolls (syncCodeFind).

import { Decoration, EditorView as CodeView, type DecorationSet } from "@codemirror/view";
import { StateEffect, StateField } from "@codemirror/state";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import type { EditorView } from "@milkdown/kit/prose/view";
import { editorOf } from "./code-pages";

/** A match in a code block, by its place in the block's text. */
export interface CodeMark {
  from: number;
  to: number;
  current: boolean;
}

/** The matches inside code blocks, by the block's position: each one's
 *  place in the block's text, and whether it is the current match. */
export function codeFindMarks(doc: PMNode, all: readonly { from: number; to: number }[], current: number): Map<number, CodeMark[]> {
  const out = new Map<number, CodeMark[]>();
  all.forEach((m, i) => {
    const $from = doc.resolve(m.from);
    if ($from.parent.type.name !== "code_block") return;
    const start = $from.start();
    const pos = start - 1;
    const marks = out.get(pos) ?? [];
    marks.push({ from: m.from - start, to: m.to - start, current: i === current });
    out.set(pos, marks);
  });
  return out;
}

const setMarks = StateEffect.define<readonly CodeMark[]>();

const match = Decoration.mark({ class: "find-match" });
const currentMatch = Decoration.mark({ class: "find-match find-current" });

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) {
      if (!e.is(setMarks)) continue;
      const len = tr.state.doc.length;
      return Decoration.set(
        e.value.filter((m) => m.from < m.to && m.to <= len).map((m) => (m.current ? currentMatch : match).range(m.from, m.to)),
        true,
      );
    }
    // Typing in the block: the find bar gives the marks again.
    return value.map(tr.changes);
  },
  provide: (f) => CodeView.decorations.from(f),
});

const installed = new WeakSet<CodeView>();
/** What each editor was last given, in brief, so it isn't given it again. */
const given = new WeakMap<CodeView, string>();
const withMarks = new Set<CodeView>();

/** Give a code block's editor its matches (none: take them away). */
export function setCodeFindMarks(cm: CodeView, marks: readonly CodeMark[]) {
  const brief = marks.map((m) => `${m.from}-${m.to}${m.current ? "*" : ""}`).join(",");
  if ((given.get(cm) ?? "") === brief) return;
  if (!installed.has(cm)) {
    installed.add(cm);
    cm.dispatch({ effects: StateEffect.appendConfig.of(field) });
  }
  given.set(cm, brief);
  cm.dispatch({ effects: setMarks.of(marks) });
  if (marks.length) withMarks.add(cm);
  else withMarks.delete(cm);
}

/** The parts of Crepe's code-block view used to make its editor. */
interface CodeBlockView {
  initializeCodeMirror?: () => void;
  initialized?: boolean;
}

/** Give every code block that is drawn its matches, and take them from the
 *  rest. The block with the current match has its editor made if it hasn't
 *  one yet, so the match can be shown. */
export function syncCodeFind(view: EditorView, all: readonly { from: number; to: number }[], current: number) {
  const marks = codeFindMarks(view.state.doc, all, current);
  const done = new Set<CodeView>();
  for (const [pos, mine] of marks) {
    const dom = view.nodeDOM(pos) as (HTMLElement & { pmViewDesc?: { spec?: CodeBlockView } }) | null;
    if (!(dom instanceof HTMLElement)) continue;
    let cm = editorOf(dom);
    if (!cm && mine.some((m) => m.current)) {
      const nv = dom.pmViewDesc?.spec;
      if (nv && !nv.initialized && typeof nv.initializeCodeMirror === "function") nv.initializeCodeMirror();
      cm = editorOf(dom);
    }
    if (!cm) continue;
    setCodeFindMarks(cm, mine);
    done.add(cm);
  }
  for (const cm of [...withMarks]) {
    if (done.has(cm)) continue;
    if (cm.dom.isConnected) setCodeFindMarks(cm, []);
    else withMarks.delete(cm);
  }
}
