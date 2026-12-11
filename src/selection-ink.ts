// Selected text looks as if it had been run over with a yellow highlighter:
// one stroke per line, translucent ink with uneven rounded ends. A browser
// selection can only be a flat colour, so the native one is made
// transparent in documents (style.css) and the strokes are drawn by this
// plugin. They sit *behind* the text, as ink on paper does: in a widget at
// the start of the document (which ProseMirror leaves alone), positioned
// with z-index -1 inside the page, whose own stacking context keeps them
// above the page's white. No blending, so text keeps its exact colour on
// every engine (WebKitGTK drew a blended layer over the text, greying it).

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { EditorView as CodeEditorView } from "@codemirror/view";
type CodeEditor = CodeEditorView;
import { editorOf } from "./code-pages";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import { pageZoom } from "./page-zoom";
import { widget } from "./a11y/widgets";

/** How far past the window's edges strokes are drawn, in window heights:
 *  they are drawn again once the page has scrolled half of it. */
const SLACK = 1;

/** Rectangles of the selected text (not of whole selected elements) that
 *  is on screen or within `SLACK` of it. Only that: a selection can be the
 *  whole of a long document, and what is far from the screen is neither
 *  seen nor (culling.ts) drawn. (It used to walk the selection's text from
 *  its start and stop after 4,000 pieces, so past that point of a long
 *  document Select all showed nothing.) */
export function textRects(range: Range, height = innerHeight): DOMRect[] {
  const root = range.commonAncestorContainer;
  const out: DOMRect[] = [];
  const add = (node: Text, start: number, end: number) => {
    if (end <= start) return;
    const r = document.createRange();
    r.setStart(node, start);
    r.setEnd(node, end);
    for (const rect of r.getClientRects()) if (rect.width > 0.5 && rect.height > 0) out.push(rect);
  };
  if (root.nodeType === Node.TEXT_NODE) {
    add(root as Text, range.startOffset, range.endOffset);
    return out;
  }
  const from = -SLACK * height;
  const to = (1 + SLACK) * height;
  const walk = (parent: Node) => {
    for (let node = parent.firstChild; node; node = node.nextSibling) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (range.intersectsNode(node)) add(node as Text, node === range.startContainer ? range.startOffset : 0, node === range.endContainer ? range.endOffset : (node as Text).length);
        continue;
      }
      if (!(node instanceof HTMLElement) && !(node instanceof SVGElement)) continue;
      // CodeMirror (code blocks) draws its own selection.
      if (node.matches(".cm-editor, .simplesaurus-meta, .selection-ink")) continue;
      const box = node.getBoundingClientRect();
      // Not drawn at all, or wholly off to one side of the window.
      if (!box.width && !box.height && !node.getClientRects().length) continue;
      if ((box.width || box.height) && (box.bottom < from || box.top > to)) continue;
      if (!range.intersectsNode(node)) continue;
      // An empty paragraph has no text to measure. Its placeholder break
      // is inside the range only if selection continues past the caret.
      // Give it a space-sized mark rather than tinting the whole block.
      if (node.matches("p > br.ProseMirror-trailingBreak:only-child")) {
        const line = box.height ? box : node.parentElement!.getBoundingClientRect();
        if (line.height) out.push(new DOMRect(line.left, line.top, line.height / 3, line.height));
      } else walk(node);
    }
  };
  walk(root);
  return out;
}

/** One rectangle per line: pieces whose middles are level are joined. */
export function lines(rects: { left: number; right: number; top: number; bottom: number }[]) {
  const sorted = [...rects].sort((a, b) => a.top + a.bottom - (b.top + b.bottom) || a.left - b.left);
  const out: { left: number; right: number; top: number; bottom: number }[] = [];
  for (const r of sorted) {
    const mid = (r.top + r.bottom) / 2;
    const line = out.find((l) => mid > l.top && mid < l.bottom && Math.abs((l.top + l.bottom) / 2 - mid) < 6);
    if (line) {
      line.left = Math.min(line.left, r.left);
      line.right = Math.max(line.right, r.right);
      line.top = Math.min(line.top, r.top);
      line.bottom = Math.max(line.bottom, r.bottom);
    } else out.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
  }
  return out;
}

/** The code blocks (diagrams too) a selection covers whole, marked so the
 *  stylesheet can tint their lines. The strokes are behind the text, and a
 *  code block's own background is in front of them; and its editor draws a
 *  selection only when the selection is inside it. So a selection from the
 *  text above a code block to the text below left the block looking
 *  unselected. */
function coveredCode(state: EditorState): Decoration[] {
  const { from, to, empty } = state.selection;
  if (empty) return [];
  const out: Decoration[] = [];
  state.doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.name !== "code_block") return !node.isTextblock;
    if (pos >= from && pos + node.nodeSize <= to) out.push(Decoration.node(pos, pos + node.nodeSize, { class: "in-selection" }));
    return false;
  });
  return out;
}

/** Code blocks the selection has one end in: their own editors are given
 *  the part of it that is theirs to show (they draw a selection whether or
 *  not the cursor is in them). Any other code block showing a selection
 *  without the cursor in it is cleared: one the selection has left, or one
 *  text was selected in before a click somewhere else. */
function showInCode(view: EditorView) {
  const { from, to, empty } = view.state.selection;
  const now = new Set<CodeEditor>();
  if (!empty)
    view.state.doc.nodesBetween(from, to, (node, pos) => {
      if (node.type.name !== "code_block") return !node.isTextblock;
      const start = pos + 1;
      const end = start + node.content.size;
      // Wholly inside it: its editor's own. All of it: tinted (coveredCode).
      if ((from >= start && to <= end) || (from <= pos && to >= pos + node.nodeSize)) return false;
      const dom = view.nodeDOM(pos);
      const cm = dom instanceof HTMLElement ? editorOf(dom) : null;
      if (!cm) return false;
      const a = Math.min(Math.max(from, start) - start, cm.state.doc.length);
      const b = Math.min(Math.min(to, end) - start, cm.state.doc.length);
      const { main } = cm.state.selection;
      if (main.from !== a || main.to !== b) cm.dispatch({ selection: { anchor: a, head: b } });
      now.add(cm);
      return false;
    });
  const showing = new Set([...view.dom.querySelectorAll<HTMLElement>(".cm-selectionBackground")].map((e) => e.closest<HTMLElement>(".cm-editor")));
  for (const ed of showing) {
    const cm = ed && CodeEditorView.findFromDOM(ed);
    if (!cm || now.has(cm) || cm.hasFocus || cm.state.selection.main.empty) continue;
    cm.dispatch({ selection: { anchor: cm.state.selection.main.head } });
  }
}

export const selectionInk = $prose(() => {
  const layer = document.createElement("div");
  layer.className = "selection-ink";
  layer.setAttribute("aria-hidden", "true");
  layer.contentEditable = "false";
  return new Plugin({
    key: new PluginKey("selection-ink"),
    props: {
      decorations: (state) =>
        DecorationSet.create(state.doc, [widget("selection-ink", 0, () => layer, { side: -1, key: "selection-ink", ignoreSelection: true }), ...coveredCode(state)]),
    },
    view(view) {
      let frame = 0;
      const draw = () => {
        frame = 0;
        if (view.isDestroyed) return;
        drawnAt = scroller?.scrollTop ?? 0;
        showInCode(view);
        const sel = document.getSelection();
        const range = sel && sel.rangeCount && !sel.isCollapsed ? sel.getRangeAt(0) : null;
        if (!range || !view.dom.contains(range.commonAncestorContainer)) return void layer.replaceChildren();
        const box = view.dom.getBoundingClientRect();
        const strokes = lines(textRects(range)).map((l, i) => {
          const s = document.createElement("div");
          s.className = `selection-stroke v${i % 3}`;
          const pad = Math.min(4, (l.bottom - l.top) * 0.18);
          // On-screen sizes are scaled with the pages; the layer isn't.
          const z = pageZoom;
          s.style.left = `${(l.left - box.left) / z - view.dom.clientLeft - pad}px`;
          s.style.top = `${(l.top - box.top) / z - view.dom.clientTop}px`;
          s.style.width = `${(l.right - l.left) / z + 2 * pad}px`;
          s.style.height = `${(l.bottom - l.top) / z}px`;
          return s;
        });
        layer.replaceChildren(...strokes);
      };
      const schedule = () => {
        if (!frame) frame = requestAnimationFrame(draw);
      };
      // Only the strokes near the screen are drawn: again as it scrolls.
      const scroller = view.dom.closest<HTMLElement>(".editor-root");
      let drawnAt = 0;
      const scrolled = () => {
        if (!scroller || !layer.firstChild && document.getSelection()?.isCollapsed !== false) return;
        if (Math.abs(scroller.scrollTop - drawnAt) > (SLACK * innerHeight) / 2) schedule();
      };
      scroller?.addEventListener("scroll", scrolled, { passive: true });
      const resize = new ResizeObserver(schedule);
      resize.observe(view.dom);
      document.addEventListener("selectionchange", schedule);
      window.addEventListener("resize", schedule);
      return {
        update: schedule,
        destroy() {
          cancelAnimationFrame(frame);
          scroller?.removeEventListener("scroll", scrolled);
          resize.disconnect();
          document.removeEventListener("selectionchange", schedule);
          window.removeEventListener("resize", schedule);
        },
      };
    },
  });
});
