// Changes from outside the app (an agent using the `simplesaurus` command,
// a text editor, a sync) go into the open document as the few edits they
// are, not as a whole new document: the rest of the page, its diagrams and
// maths, and the scroll position stay as they were, so nothing flickers.
//
// An agent's change is also shown the way a person's is in a shared
// document (collab.ts): a cursor with its name where it last wrote, its
// badge in the document bar, and what it added highlighted in its colour
// for a few seconds.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { Mark as ProseMark, type Fragment, type Node as ProseNode } from "@milkdown/kit/prose/model";
import { widget } from "./a11y/widgets";

/** How long what an agent added stays highlighted, then how long it fades. */
export const HIGHLIGHT_MS = 5000;
const FADE_MS = 600;
/** How long the agent's cursor and badge stay after its last change. */
const PRESENT_MS = 8000;
/** Above this many pairs of changed blocks, the blocks aren't matched up one by one. */
const MAX_MATCH = 250_000;

export const AGENT_NAME = "Agent";

type Hunk = { fromA: number; toA: number; fromB: number; toB: number };

// What's on screen has things the file doesn't say, filled in by plugins
// after the document was read (a heading's id): so a block is the same as
// the file's when they differ only where the file's has an attribute's
// default. Otherwise every heading would count as changed by every write.

/** Same type, marks and attributes (an attribute left at its default in `b`
 *  counts as the same). */
function sameMarkup(a: ProseNode, b: ProseNode): boolean {
  if (a.type !== b.type || !ProseMark.sameSet(a.marks, b.marks)) return false;
  for (const [k, spec] of Object.entries(b.type.spec.attrs ?? {})) {
    const va = a.attrs[k];
    const vb = b.attrs[k];
    if (va === vb || ("default" in spec && vb === spec.default)) continue;
    if (JSON.stringify(va) !== JSON.stringify(vb)) return false;
  }
  return true;
}

function same(a: ProseNode, b: ProseNode): boolean {
  if (a === b) return true;
  if (!sameMarkup(a, b)) return false;
  if (a.isText) return a.text === b.text;
  if (a.childCount !== b.childCount) return false;
  for (let i = 0; i < a.childCount; i++) if (!same(a.child(i), b.child(i))) return false;
  return true;
}

// Fragment.findDiffStart / findDiffEnd (prosemirror-model), comparing by `sameMarkup`.

function diffStart(a: Fragment, b: Fragment, pos: number): number | null {
  for (let i = 0; ; i++) {
    if (i === a.childCount || i === b.childCount) return a.childCount === b.childCount ? null : pos;
    const ca = a.child(i);
    const cb = b.child(i);
    if (ca === cb) {
      pos += ca.nodeSize;
      continue;
    }
    if (!sameMarkup(ca, cb)) return pos;
    if (ca.isText && ca.text !== cb.text) {
      for (let j = 0; ca.text![j] === cb.text![j]; j++) pos++;
      return pos;
    }
    if (ca.content.size || cb.content.size) {
      const inner = diffStart(ca.content, cb.content, pos + 1);
      if (inner != null) return inner;
    }
    pos += ca.nodeSize;
  }
}

function diffEnd(a: Fragment, b: Fragment, posA: number, posB: number): { a: number; b: number } | null {
  for (let iA = a.childCount, iB = b.childCount; ; ) {
    if (iA === 0 || iB === 0) return iA === iB ? null : { a: posA, b: posB };
    const ca = a.child(--iA);
    const cb = b.child(--iB);
    if (ca === cb) {
      posA -= ca.nodeSize;
      posB -= ca.nodeSize;
      continue;
    }
    if (!sameMarkup(ca, cb)) return { a: posA, b: posB };
    if (ca.isText && ca.text !== cb.text) {
      const ta = ca.text!;
      const tb = cb.text!;
      for (let k = 0; k < Math.min(ta.length, tb.length) && ta[ta.length - k - 1] === tb[tb.length - k - 1]; k++) {
        posA--;
        posB--;
      }
      return { a: posA, b: posB };
    }
    if (ca.content.size || cb.content.size) {
      const inner = diffEnd(ca.content, cb.content, posA - 1, posB - 1);
      if (inner) return inner;
    }
    posA -= ca.nodeSize;
    posB -= cb.nodeSize;
  }
}

/** Start position of each child of `doc` (and the content's end). */
function starts(doc: ProseNode): number[] {
  const out = [0];
  doc.forEach((n) => out.push(out[out.length - 1] + n.nodeSize));
  return out;
}

/** The runs of top-level blocks that differ between `a` and `b`, as
 *  positions in each: blocks the same in both (matched in order, longest
 *  common run) are left out, so one changed paragraph is one hunk however
 *  long the document. */
function blockHunks(a: ProseNode, b: ProseNode): Hunk[] {
  const ca: ProseNode[] = [];
  const cb: ProseNode[] = [];
  a.forEach((n) => ca.push(n));
  b.forEach((n) => cb.push(n));
  const pa = starts(a);
  const pb = starts(b);
  let head = 0;
  while (head < ca.length && head < cb.length && same(ca[head], cb[head])) head++;
  let tail = 0;
  while (tail < ca.length - head && tail < cb.length - head && same(ca[ca.length - 1 - tail], cb[cb.length - 1 - tail])) tail++;
  const n = ca.length - head - tail;
  const m = cb.length - head - tail;
  if (n === 0 && m === 0) return [];
  // Matched pairs (index in a, index in b) inside the middle.
  const pairs: [number, number][] = [];
  if (n > 0 && m > 0 && n * m <= MAX_MATCH) {
    // Longest common subsequence, by suffix lengths.
    const w = m + 1;
    const len = new Uint32Array((n + 1) * w);
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        len[i * w + j] = same(ca[head + i], cb[head + j]) ? len[(i + 1) * w + j + 1] + 1 : Math.max(len[(i + 1) * w + j], len[i * w + j + 1]);
    let i = 0;
    let j = 0;
    while (i < n && j < m) {
      if (same(ca[head + i], cb[head + j])) pairs.push([head + i++, head + j++]);
      else if (len[(i + 1) * w + j] >= len[i * w + j + 1]) i++;
      else j++;
    }
  }
  pairs.push([ca.length - tail, cb.length - tail]);
  const hunks: Hunk[] = [];
  let ia = head;
  let ib = head;
  for (const [ma, mb] of pairs) {
    if (ma > ia || mb > ib) hunks.push({ fromA: pa[ia], toA: pa[ma], fromB: pb[ib], toB: pb[mb] });
    ia = ma + 1;
    ib = mb + 1;
  }
  return hunks;
}

/** Where, inside two runs of blocks, they start and stop differing. */
function narrow(fa: Fragment, fb: Fragment): { start: number; endA: number; endB: number } | null {
  const start = diffStart(fa, fb, 0);
  if (start == null) return null;
  let { a: endA, b: endB } = diffEnd(fa, fb, fa.size, fb.size)!;
  // Repeated text (adding "ab" after "ab") makes the two ends overlap.
  const overlap = start - Math.min(endA, endB);
  if (overlap > 0) {
    endA += overlap;
    endB += overlap;
  }
  return { start, endA, endB };
}

/** A transaction that turns the editor's document into `next` with as
 *  small edits as it can, and what they added and where the last one ends.
 *  `tag` marks the transaction (made here, the caller can't). */
export function changeTo(state: EditorState, next: ProseNode, tag: (tr: Transaction) => Transaction = (t) => t): { tr: Transaction; added: { from: number; to: number }[]; end: number | null } {
  const doc = state.doc;
  const tr = tag(state.tr);
  const added: { from: number; to: number }[] = [];
  let end: number | null = null;
  // Last first, so the earlier positions in `doc` still hold.
  for (const h of blockHunks(doc, next).reverse()) {
    const d = narrow(doc.content.cut(h.fromA, h.toA), next.content.cut(h.fromB, h.toB));
    if (!d) continue;
    tr.replace(h.fromA + d.start, h.fromA + d.endA, next.slice(h.fromB + d.start, h.fromB + d.endB));
    if (d.endB > d.start) added.unshift({ from: h.fromB + d.start, to: h.fromB + d.endB });
    end ??= h.fromB + d.endB;
  }
  if (same(tr.doc, next)) return { tr, added, end };
  // The edits didn't fit together into `next` exactly (rare): the whole
  // document, as before, with what changed found in one piece.
  const whole = tag(state.tr.replaceWith(0, doc.content.size, next.content));
  const d = narrow(doc.content, next.content);
  return { tr: whole, added: d && d.endB > d.start ? [{ from: d.start, to: d.endB }] : [], end: d ? d.endB : null };
}

// ------------------------------------------------------ the agent, shown

type Mark = { id: number; from: number; to: number; fading: boolean };
type AgentState = { cursor: number | null; marks: Mark[] };
type Meta = { wrote: { added: { from: number; to: number }[]; end: number | null; ids: number[] } } | { fade: number } | { drop: number } | { leave: true };

const key = new PluginKey<AgentState>("agent-edits");
let nextId = 1;

/** The agent's cursor, as a person's is drawn in a shared document. */
function cursorWidget(): HTMLElement {
  const caret = document.createElement("span");
  caret.className = "ProseMirror-yjs-cursor agent-cursor";
  const label = document.createElement("div");
  label.textContent = AGENT_NAME;
  caret.append(label);
  return caret;
}

function decorations(state: EditorState): DecorationSet {
  const s = key.getState(state)!;
  if (s.cursor === null && !s.marks.length) return DecorationSet.empty;
  const doc = state.doc;
  const decos: Decoration[] = [];
  for (const m of s.marks) {
    const cls = m.fading ? "agent-added fading" : "agent-added";
    decos.push(Decoration.inline(m.from, m.to, { class: cls }));
    // Blocks drawn by their own views (diagrams, images, maths) take no
    // inline highlight: they get a ring.
    doc.nodesBetween(m.from, m.to, (n, pos) => {
      if (n.isBlock && n.isAtom && pos >= m.from && pos + n.nodeSize <= m.to) decos.push(Decoration.node(pos, pos + n.nodeSize, { class: cls.replace("agent-added", "agent-added-block") }));
      return !n.isTextblock;
    });
  }
  if (s.cursor !== null) decos.push(widget("agent-cursor", Math.min(s.cursor, doc.content.size), cursorWidget, { key: "agent-cursor", side: 10, ignoreSelection: true }));
  return DecorationSet.create(doc, decos);
}

// Whether the agent is in the open document, for its badge.
let present = false;
const listeners = new Set<() => void>();
function setPresent(on: boolean) {
  if (present === on) return;
  present = on;
  for (const f of listeners) f();
}

/** The agent, as one of the people in the document (for `avatars`), while it's editing. */
export function agentPeople(): { name: string; colour: string; title: string }[] {
  return present ? [{ name: AGENT_NAME, colour: "var(--agent)", title: "An agent is editing this document" }] : [];
}

/** Call `f` when the agent comes or goes; returns a function that stops it. */
export function onAgentPresence(f: () => void): () => void {
  listeners.add(f);
  return () => listeners.delete(f);
}

// Timers of the view the agent is shown in (one editor at a time).
let shownIn: EditorView | null = null;
let timers: number[] = [];
let leaveTimer = 0;
function later(view: EditorView, ms: number, meta: Meta) {
  timers.push(window.setTimeout(() => {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, meta).setMeta("addToHistory", false));
  }, ms));
}

/** Show that an agent just made the change `added`/`end` (from `changeTo`,
 *  already dispatched): its cursor at `end`, what it added highlighted. */
export function showAgentEdit(view: EditorView, added: { from: number; to: number }[], end: number | null) {
  if (shownIn !== view) stopTimers();
  shownIn = view;
  const ids = added.map(() => nextId++);
  view.dispatch(view.state.tr.setMeta(key, { wrote: { added, end, ids } } satisfies Meta).setMeta("addToHistory", false));
  for (const id of ids) {
    later(view, HIGHLIGHT_MS, { fade: id });
    later(view, HIGHLIGHT_MS + FADE_MS, { drop: id });
  }
  setPresent(true);
  clearTimeout(leaveTimer);
  leaveTimer = window.setTimeout(() => {
    if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(key, { leave: true } satisfies Meta).setMeta("addToHistory", false));
    setPresent(false);
  }, PRESENT_MS);
}

function stopTimers() {
  for (const t of timers) clearTimeout(t);
  timers = [];
  clearTimeout(leaveTimer);
  shownIn = null;
  setPresent(false);
}

export const agentEdits = $prose(
  () =>
    new Plugin<AgentState>({
      key,
      state: {
        init: () => ({ cursor: null, marks: [] }),
        apply(tr, prev): AgentState {
          let s = prev;
          if (tr.docChanged) {
            const marks: Mark[] = [];
            for (const m of s.marks) {
              const from = tr.mapping.map(m.from, 1);
              const to = tr.mapping.map(m.to, -1);
              if (to > from) marks.push({ ...m, from, to });
            }
            s = { cursor: s.cursor === null ? null : tr.mapping.map(s.cursor, -1), marks };
          }
          const meta = tr.getMeta(key) as Meta | undefined;
          if (!meta) return s;
          if ("wrote" in meta) {
            const fresh = meta.wrote.added.map((r, i) => ({ id: meta.wrote.ids[i], from: r.from, to: r.to, fading: false }));
            // In the text it ended in: the gap after a block can be drawn
            // somewhere else (after the References, where footnotes are).
            const end = meta.wrote.end === null ? null : Selection.near(tr.doc.resolve(Math.min(meta.wrote.end, tr.doc.content.size)), -1).head;
            return { cursor: end ?? s.cursor, marks: [...s.marks, ...fresh] };
          }
          if ("fade" in meta) return { ...s, marks: s.marks.map((m) => (m.id === meta.fade ? { ...m, fading: true } : m)) };
          if ("drop" in meta) return { ...s, marks: s.marks.filter((m) => m.id !== meta.drop) };
          return { ...s, cursor: null };
        },
      },
      props: { decorations },
      view: () => ({
        destroy: () => stopTimers(),
      }),
    }),
);
