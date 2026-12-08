// Page breaks inside code blocks and diagrams (see pagination.ts).
//
// A code block is a CodeMirror editor, which owns its lines and rebuilds
// any that are changed from outside, so a page break can't be added to a
// line's DOM. It is given to CodeMirror instead, as decorations: a block
// widget for the space above the line that starts a page (the rest of the
// page, the gap, the next top margin), and line attributes that, in book
// layout, move the lines of later pages to their sheet.

import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { pageZoom } from "./page-zoom";

export interface CodePages {
  /** 0-based line that starts a page, and the space above it. */
  breaks: { line: number; spacer: number }[];
  /** Book layout: lines from `line` on move by dx, dy (until the next shift). */
  shifts: { line: number; dx: number; dy: number }[];
}

const setPages = StateEffect.define<CodePages | null>();

class Spacer extends WidgetType {
  constructor(readonly h: number) {
    super();
  }
  eq(o: Spacer) {
    return o.h === this.h;
  }
  toDOM() {
    const d = document.createElement("div");
    d.className = "cm-page-spacer";
    // Room between pages, nothing to read (a11y/registry.ts covers ProseMirror's widgets; this one is CodeMirror's).
    d.setAttribute("aria-hidden", "true");
    d.style.height = `${this.h}px`;
    return d;
  }
  get estimatedHeight() {
    return this.h;
  }
  ignoreEvent() {
    return true;
  }
}

function build(state: EditorState, p: CodePages | null): DecorationSet {
  if (!p || (!p.breaks.length && !p.shifts.length)) return Decoration.none;
  const out: Range<Decoration>[] = [];
  const shifts = [...p.shifts].sort((a, b) => a.line - b.line);
  for (let n = 0; n < state.doc.lines; n++) {
    const line = state.doc.line(n + 1);
    const br = p.breaks.find((b) => b.line === n);
    if (br) out.push(Decoration.widget({ widget: new Spacer(br.spacer), block: true, side: -1 }).range(line.from));
    const sh = shifts.filter((s) => s.line <= n).pop();
    const attributes: Record<string, string> = { class: br ? "cm-split-line cm-page-first" : "cm-split-line" };
    if (sh && (sh.dx || sh.dy)) attributes.style = `transform: translate(${sh.dx}px, ${sh.dy}px)`;
    out.push(Decoration.line({ attributes }).range(line.from));
  }
  return Decoration.set(out, true);
}

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(setPages)) return build(tr.state, e.value);
    return tr.docChanged ? Decoration.none : value;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const installed = new WeakSet<EditorView>();
const withPages = new Set<EditorView>();

/** The CodeMirror editor inside a code block's DOM. */
export function editorOf(dom: HTMLElement): EditorView | null {
  const ed = dom.querySelector<HTMLElement>(".cm-editor");
  return ed ? EditorView.findFromDOM(ed) : null;
}

/** Set (or with null, clear) a code block's page breaks. DOM updates at once. */
export function setCodePages(cm: EditorView, p: CodePages | null) {
  if (!p && !withPages.has(cm)) return;
  if (!installed.has(cm)) {
    installed.add(cm);
    cm.dispatch({ effects: StateEffect.appendConfig.of(field) });
  }
  cm.dispatch({ effects: setPages.of(p) });
  if (p) withPages.add(cm);
  else withPages.delete(cm);
}

/** Clear every code block's page breaks (before measuring). */
export function clearAllCodePages() {
  for (const cm of [...withPages]) {
    if (!cm.dom.isConnected) withPages.delete(cm);
    else setCodePages(cm, null);
  }
}

/** Each line's top and bottom, relative to the top of `relativeTo`: from
 *  the rendered lines when all are drawn, else from CodeMirror's own record
 *  of line heights (it draws only lines near the window). */
export function lineTops(cm: EditorView, relativeTo: HTMLElement): { top: number; bottom: number }[] {
  const base = relativeTo.getBoundingClientRect().top;
  const lines = [...cm.contentDOM.querySelectorAll<HTMLElement>(":scope > .cm-line")];
  if (lines.length === cm.state.doc.lines) {
    return lines.map((l) => {
      const r = l.getBoundingClientRect();
      return { top: (r.top - base) / pageZoom, bottom: (r.bottom - base) / pageZoom };
    });
  }
  // On-screen positions are scaled with the pages; CodeMirror's line
  // heights aren't.
  const docTop = (cm.documentTop - base) / pageZoom;
  const out: { top: number; bottom: number }[] = [];
  for (let n = 1; n <= cm.state.doc.lines; n++) {
    const b = cm.lineBlockAt(cm.state.doc.line(n).from);
    out.push({ top: docTop + b.top, bottom: docTop + b.bottom });
  }
  return out;
}
