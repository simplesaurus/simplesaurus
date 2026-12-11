// Blocks far from the screen aren't drawn. The browser's own work for a key
// (styles, layout, painting) grows with the length of the page, whatever
// our code does: at 150,000 words a key takes it about 50 ms. So only the
// blocks near the screen are laid out, as a 3D scene draws only what the
// camera sees; the rest are `display: none`, and the space they took is
// kept as a margin on the block after them, from their sizes as last
// measured. The scrollbar, and where everything is, stay as they were.
//
// It is done with a stylesheet of `:nth-child` rules, not by touching the
// blocks: ProseMirror watches its DOM, and a key typed among the blocks on
// screen changes neither the rules nor anything else here.
//
// What is always drawn: the blocks within a few screens of the screen, the
// first block, and the blocks holding the ends of the selection. By default
// the last block and unmeasured blocks are drawn too. Only the experimental
// mode guesses the space for blocks never drawn. Code that needs a far block on screen (a jump
// to a heading, a find) calls `reveal` first; code that needs to know where
// one is without drawing it calls `placeOf`.
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { $prose } from "@milkdown/kit/utils";
import { cancelIdle, whenIdle } from "./idle";
import { unlessResizing } from "./resizing";

/** A block's place as last measured: its height, the space between it and
 *  the next block (their margins, collapsed), and where it sits across the
 *  column. */
export interface Size {
  h: number;
  gap: number;
  x: number;
  w: number;
}

/** Where the document's blocks are while some aren't drawn (`i`: a
 *  block's place among the document's blocks). */
export interface Places {
  /** Whether block `i` is drawn: if so, measure it itself. */
  drawn(i: number): boolean;
  /** Where block `i` starts, in px down the window, as last measured. */
  top(i: number): number;
  /** Its size as last measured. */
  size(i: number): Size | undefined;
}

/** Blocks `from` up to (not including) `to`, by their place in the document. */
export type Range = [from: number, to: number];

/** Documents shorter than this (in blocks) are drawn whole. */
export const MIN_BLOCKS = 200;
/** The space between blocks, where it hasn't been measured. */
const GAP = 16;
/** The editor's children that aren't blocks of the document: widgets, and
 *  the cursor Crepe draws. */
const CURSOR = ".prosemirror-virtual-cursor";
const NOT_BLOCKS = [".ProseMirror-widget", CURSOR];
const NOT_BLOCK = NOT_BLOCKS.join(",");

/** The ranges drawn: the window with what must be kept, in order, joined
 *  where they touch. `keep` holds blocks or ranges; all within 0..count. */
export function shownRanges(count: number, window: Range, keep: (number | Range)[]): Range[] {
  const all: Range[] = [window, ...keep.map((k): Range => (typeof k === "number" ? [k, k + 1] : k))]
    .map(([a, b]): Range => [Math.max(0, a), Math.min(count, b)])
    .filter(([a, b]) => a < b)
    .sort((p, q) => p[0] - q[0]);
  const out: Range[] = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push([r[0], r[1]]);
  }
  return out;
}

/** The ranges not drawn, given those drawn. */
export function hiddenRanges(count: number, shown: Range[]): Range[] {
  const out: Range[] = [];
  let at = 0;
  for (const [a, b] of shown) {
    if (a > at) out.push([at, a]);
    at = b;
  }
  if (at < count) out.push([at, count]);
  return out;
}

/** The ranges drawn, widened until each starts and ends where it may:
 *  it starts at a block that `mayStart` (one that takes up room, so that a
 *  margin on it holds the space of the hidden blocks before it, with
 *  nothing but the block before between them), and ends before a block
 *  that `mayEnd` it. The document's ends always may. */
export function settle(count: number, shown: Range[], mayStart: (i: number) => boolean, mayEnd: (i: number) => boolean): Range[] {
  return shownRanges(
    count,
    [0, 0],
    shown.map(([a, b]): Range => {
      while (a > 0 && !mayStart(a)) a--;
      while (b < count && !mayEnd(b)) b++;
      return [a, b];
    }),
  );
}

/** The stylesheet that hides `hidden`: each range given by where its
 *  blocks are among the editor's children (`from` up to `to`, counting from
 *  0), with the height it took (`space`), which the child after it takes as
 *  its top margin.
 *
 *  Plain `:nth-child(n)`, not `:nth-child(n of selector)`: the browser
 *  works out the second again for every child whenever any child's class
 *  changes, and the drawn cursor's does at every key. */
export function cullRules(scope: string, hidden: { from: number; to: number | null; space: number; gap?: number }[]): string {
  return hidden
    .map(({ from, to, space, gap }) =>
      to === null
        ? // To the end, and whatever comes after (a document still opening
          // adds blocks there, which are never laid out): the space goes on
          // a box after the last child. The drawn cursor is a child too.
          `${scope}>:nth-child(n+${from + 1}):not(${CURSOR}){display:none!important}${scope}::after{content:"";display:block;height:${space.toFixed(3)}px;margin-top:${(gap ?? 0).toFixed(3)}px}`
        : `${scope}>:nth-child(n+${from + 1}):nth-child(-n+${to}){display:none!important}${scope}>:nth-child(${to + 1}){margin-top:${space.toFixed(3)}px!important}`,
    )
    .join("\n");
}

/** The blocks any part of which lies between `from` and `to` (px down the
 *  document), given where each block starts (`tops`, one more than there
 *  are blocks: the last is where the document ends). */
export function blocksBetween(tops: ArrayLike<number>, from: number, to: number): Range {
  const count = tops.length - 1;
  // The first block ending after `from`; the first starting at or after `to`.
  let lo = 0;
  let hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid + 1]! > from) hi = mid;
    else lo = mid + 1;
  }
  const first = lo;
  hi = count;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (tops[mid]! >= to) hi = mid;
    else lo = mid + 1;
  }
  return [Math.min(first, Math.max(0, count - 1)), Math.max(lo, Math.min(count, first + 1))];
}

/** The blocks that differ between two documents: from block `from`, up to
 *  `was` in the old one and `now` in the new. (Blocks an edit leaves alone
 *  are the same objects, so this compares pointers.) */
export function changedBlocks(old: PMNode, doc: PMNode): { from: number; was: number; now: number } {
  const m = old.childCount;
  const n = doc.childCount;
  let from = 0;
  while (from < n && from < m && old.child(from) === doc.child(from)) from++;
  let same = 0;
  while (same < n - from && same < m - from && old.child(m - 1 - same) === doc.child(n - 1 - same)) same++;
  return { from, was: m - same, now: n - same };
}

/** A guess at the size of a block that has never been drawn, from the
 *  blocks of its kind that have: a line fitted through their heights
 *  against how much they hold (a paragraph twice as long is about twice as
 *  tall), and the usual gap after them. Right on average, wrong for any one
 *  block; a block is measured when it is first drawn. */
export class Guesses {
  private kinds = new Map<string, { n: number; x: number; y: number; xx: number; xy: number; gap: number; left: number; width: number }>();
  private all = { n: 0, y: 0 };

  add(kind: string, holds: number, size: Size) {
    let k = this.kinds.get(kind);
    if (!k) this.kinds.set(kind, (k = { n: 0, x: 0, y: 0, xx: 0, xy: 0, gap: 0, left: 0, width: 0 }));
    k.n++;
    k.x += holds;
    k.y += size.h;
    k.xx += holds * holds;
    k.xy += holds * size.h;
    k.gap += size.gap;
    k.left += size.x;
    k.width += size.w;
    this.all.n++;
    this.all.y += size.h;
  }

  size(kind: string, holds: number): Size {
    const k = this.kinds.get(kind);
    // A kind not yet seen: the height of the average block.
    if (!k) return { h: this.all.n ? this.all.y / this.all.n : 40, gap: GAP, x: 0, w: 0 };
    const spread = k.n * k.xx - k.x * k.x;
    const mean = k.y / k.n;
    let h = mean;
    if (k.n >= 3 && spread > 0) {
      const slope = (k.n * k.xy - k.x * k.y) / spread;
      h = mean + slope * (holds - k.x / k.n);
    }
    return { h: Math.max(h, 0.3 * mean), gap: k.gap / k.n, x: k.left / k.n, w: k.width / k.n };
  }
}

const within = (shown: Range[], i: number) => shown.some(([a, b]) => i >= a && i < b);

/** Ranges of the old document's blocks, as ranges of the new one's: those
 *  after the change move along, and the changed blocks themselves are left
 *  out (`changedBlocks` gives `from`, `was` and `now`). */
export function moved(ranges: Range[], from: number, was: number, now: number): Range[] {
  const by = now - was;
  const out: Range[] = [];
  for (const [a, b] of ranges) {
    if (a < from) out.push([a, Math.min(b, from)]);
    if (b > was) out.push([Math.max(a, was) + by, b + by]);
  }
  return out.filter(([a, b]) => a < b);
}

class Culler {
  private sizes = new WeakMap<PMNode, Size>();
  private guesses = cullingMode() === "estimate" ? new Guesses() : null;
  /** The ranges drawn; null while everything is. */
  private shown: Range[] | null = null;
  private readonly style = document.createElement("style");
  private readonly root: HTMLElement | null;
  private readonly watch: ResizeObserver | null = null;
  private readonly look: MutationObserver | null = null;
  private fontsCame = () => this.forget();
  private forgets = 0;
  private width = 0;
  private idle = 0;
  /** Where the scroller was when the window was last chosen. */
  private plannedAt = 0;
  /** A block asked for by `reveal`, kept drawn until the window moves. */
  private pinned: number | null = null;
  /** How many children the editor had when the rules were written (they
   *  count children: a widget coming or going puts them out). */
  private children = 0;
  /** Counted, for tests and the speed checks. */
  plans = 0;

  constructor(private readonly view: EditorView) {
    this.root = view.dom.closest<HTMLElement>(".editor-root");
    this.style.dataset.culling = "";
    document.head.append(this.style);
    this.root?.addEventListener("scroll", this.scrolled, { passive: true });
    if (typeof ResizeObserver === "function") {
      // A new width gives every block a new height: start again.
      const newWidth = () => {
        const w = view.dom.clientWidth;
        if (w === this.width) return;
        this.width = w;
        this.forget();
      };
      // While a panel's edge is dragged, once it's let go (resizing.ts).
      this.watch = new ResizeObserver(() => unlessResizing(newWidth));
      this.watch.observe(view.dom);
    }
    // Settings that change how tall blocks are (the size of the text, the
    // layout, the theme's fonts) are set on the page's root element; a font
    // arriving late changes it too.
    if (typeof MutationObserver === "function") {
      this.look = new MutationObserver(() => this.forget());
      this.look.observe(document.documentElement, { attributes: true });
    }
    document.fonts?.addEventListener?.("loadingdone", this.fontsCame);
    this.later();
  }

  /** Whether blocks may be left undrawn here at all. */
  private allowed(): boolean {
    return !!this.root && this.root.clientHeight > 0 && this.view.state.doc.childCount >= MIN_BLOCKS && !paged() && !wholeForReader() && cullingMode() !== "off";
  }

  /** What was measured dropped (the width, the layout, the fonts or the
   *  size of the text changed): the blocks drawn are measured again now,
   *  and the others guessed from them until they are next drawn. */
  forget() {
    this.style.dataset.forgets = String(++this.forgets);
    this.sizes = new WeakMap();
    if (!this.guesses) return this.drawAll();
    this.guesses = new Guesses();
    if (this.shown) this.plan();
    else this.later();
  }

  /** Every block drawn (for code that measures them all: pagination). */
  drawAll() {
    this.all();
    this.later();
  }

  private all() {
    if (!this.shown) return;
    this.shown = null;
    this.style.textContent = "";
  }

  /** Choose again in an idle moment (the first time, and after anything
   *  that drew everything). */
  private later() {
    cancelIdle(this.idle);
    this.idle = whenIdle(() => !this.view.isDestroyed && this.plan(), { timeout: 1500, wait: 300 });
  }

  private scrolled = () => {
    if (!this.shown || !this.root) return;
    // Within three quarters of a screen of where it was chosen, the window
    // (two screens either side) still covers the screen.
    if (Math.abs(this.root.scrollTop - this.plannedAt) < this.root.clientHeight * 0.75) return;
    this.pinned = null;
    this.plan();
  };

  /** The blocks' elements, in document order, and where each is among the
   *  editor's children (which widgets are too); null if they aren't the
   *  document's blocks one for one. */
  private elements(): { kids: HTMLElement[]; at: number[] } | null {
    const kids: HTMLElement[] = [];
    const at: number[] = [];
    let i = 0;
    for (const el of this.view.dom.children) {
      if (!el.matches(NOT_BLOCK)) {
        kids.push(el as HTMLElement);
        at.push(i);
      }
      i++;
    }
    this.children = i;
    return kids.length === this.view.state.doc.childCount ? { kids, at } : null;
  }

  /** Measure the blocks drawn now. */
  private measure(kids: HTMLElement[]) {
    const doc = this.view.state.doc;
    const fresh: [PMNode, Size][] = [];
    for (const [a, b] of this.shown ?? [[0, kids.length] as Range]) {
      let before: { size: Size; bottom: number } | null = null;
      for (let i = a; i < b; i++) {
        const el = kids[i]!;
        const node = doc.child(i);
        // Hidden by something else (a metadata block): no height, no gap.
        if (!el.offsetParent) {
          this.sizes.set(node, { h: 0, gap: 0, x: 0, w: 0 });
          continue;
        }
        // (To the fraction of a pixel: whole pixels are out by a few over
        // the length of a long document.)
        const r = el.getBoundingClientRect();
        const top = r.top;
        const size: Size = { h: r.height, gap: this.sizes.get(node)?.gap ?? GAP, x: el.offsetLeft, w: r.width };
        // (Between blocks drawn side by side only: the first of a range
        // has the space of the hidden blocks before it as its margin.)
        if (before) before.size.gap = top - before.bottom;
        // (After the last block there is nothing to measure to: its margin.)
        if (this.guesses && i === kids.length - 1) size.gap = parseFloat(getComputedStyle(el).marginBottom) || 0;
        const first = this.guesses && !this.sizes.has(node);
        this.sizes.set(node, size);
        if (first) fresh.push([node, size]);
        before = { size, bottom: top + size.h };
      }
    }
    // (Once the gap after each is known.)
    for (const [node, size] of fresh) this.guesses?.add(node.type.name, node.content.size, size);
  }

  /** A block's size: as last measured, or guessed if it never has been. */
  private sizeOf = (node: PMNode) => this.sizes.get(node) ?? this.guesses?.size(node.type.name, node.content.size);

  /** Whether block `i` takes up room: not hidden by something else (as
   *  far as is known: a block not yet measured is taken to). */
  private solid = (i: number): boolean => {
    const s = this.sizes.get(this.view.state.doc.child(i));
    return !s || s.h > 0 || s.w > 0;
  };

  /** Where each block starts, down from the top of the first (and, last,
   *  where the document ends), from the sizes measured. */
  private tops(): Float64Array {
    const doc = this.view.state.doc;
    const tops = new Float64Array(doc.childCount + 1);
    let at = 0;
    doc.forEach((node, _pos, i) => {
      tops[i] = at;
      const s = this.sizeOf(node);
      if (s) at += s.h + s.gap;
    });
    tops[doc.childCount] = at;
    return tops;
  }

  /** Choose what is drawn, from where the screen is now.
   *  `stale`: the document has changed under the rules, so which blocks
   *  are drawn at this moment isn't known for sure: nothing is measured
   *  (a block the old rules hide would be taken to have no height). */
  plan(stale = false, fresh?: Range) {
    const view = this.view;
    const root = this.root;
    const found = root && this.allowed() ? this.elements() : null;
    if (!root || !found) return this.all();
    const { kids, at } = found;
    const doc = view.state.doc;
    const count = doc.childCount;
    if (!stale) this.measure(kids);
    const tops = this.tops();
    // Where the document's first block would start, down the window: from
    // a block that is drawn.
    let known = -1;
    for (const [a, b] of this.shown ?? [[0, count] as Range]) {
      for (let i = a; i < b && known < 0; i++) if (kids[i]!.offsetParent) known = i;
      if (known >= 0) break;
    }
    if (known < 0) return this.all();
    const edge = root.getBoundingClientRect().top;
    const start = kids[known]!.getBoundingClientRect().top - edge - tops[known]!;
    const screen = root.clientHeight;
    const window = blocksBetween(tops, -start - 2 * screen, -start + 3 * screen);
    const sel = view.state.selection;
    // (A block never drawn needn't be: its size is guessed. So a document
    // still opening lays out only its start.)
    const keep: (number | Range)[] = [0];
    if (!this.guesses) {
      let last = count - 1;
      while (last > 0 && !this.solid(last)) last--;
      keep.push([last, count]);
      if (fresh) keep.push(fresh);
    }
    for (const i of [sel.$anchor.index(0), sel.$head.index(0)]) keep.push([i - 1, i + 2]);
    if (this.pinned !== null) keep.push([this.pinned - 1, this.pinned + 2]);
    // A range starts at a block that takes up room and comes straight
    // after the block before (a widget between them would be hidden with
    // the blocks, or left above the space they took).
    const beside = (i: number) => at[i]! - at[i - 1]! === 1;
    const settled = (ranges: Range[]) => settle(count, ranges, (i) => this.solid(i) && beside(i), beside);
    // Out of step with the document, what is drawn stays drawn (and the
    // selection's blocks join it): only the rules are written again.
    // Choosing afresh could swap a block whose size was guessed for the
    // block itself, and the page would move by how far out the guess was.
    const shown = settled(this.guesses && stale && this.shown ? shownRanges(count, [0, 0], [...this.shown, ...keep]) : shownRanges(count, window, keep));
    // A block on screen now, to hold still while the rest changes.
    const [onScreen] = blocksBetween(tops, -start, -start + 1);
    // (Not when the rules are out of step with the document: the page is
    // then, for this moment, laid out with the wrong blocks hidden, and
    // writing the rules again puts it back where it was. Holding a block
    // to where it sat in between moved the page at every selection, which
    // adds and takes away a child of the editor.)
    const held = stale || (this.shown && !within(this.shown, onScreen)) ? null : kids[onScreen]!;
    const before = held?.offsetParent ? held.getBoundingClientRect().top : null;
    this.apply(shown, tops, at);
    // A block just changed that turns out to take no room can't carry the
    // space of the hidden blocks before it: measure it, and choose again.
    const hollow = this.shown!.filter(([a]) => a > 0 && !kids[a]!.offsetParent);
    if (hollow.length) {
      for (const [a] of hollow) this.sizes.set(doc.child(a), { h: 0, gap: 0, x: 0, w: 0 });
      this.apply(settled(this.shown!), tops, at);
    }
    if (before !== null && held!.offsetParent) {
      const shift = held!.getBoundingClientRect().top - before;
      if (Math.abs(shift) > 0.5) root.scrollTop += shift;
    }
    this.plannedAt = root.scrollTop;
    this.style.dataset.plans = String(++this.plans);
  }

  private apply(shown: Range[], tops: ArrayLike<number>, at: number[]) {
    const doc = this.view.state.doc;
    const count = doc.childCount;
    this.shown = shown;
    const rules = hiddenRanges(count, shown).map(([a, b]) => {
      const gap = this.sizeOf(doc.child(a - 1))?.gap ?? GAP;
      // From the bottom of the block before the range to the top of the
      // one after; or, with none after, the box that stands for the rest.
      return b === count ? { from: at[a]!, to: null, space: tops[b]! - tops[a]!, gap } : { from: at[a]!, to: at[b]!, space: tops[b]! - tops[a]! + gap };
    });
    const text = `@media screen{\n${cullRules(".editor-root .ProseMirror", rules)}\n}`;
    if (this.style.textContent !== text) this.style.textContent = text;
  }

  update(view: EditorView, prev: EditorState) {
    const state = view.state;
    if (!this.shown) {
      // Straight away where it may be (a long document opening in pieces:
      // the pieces to come are then never laid out); else when idle.
      if (prev.doc !== state.doc) this.guesses && this.allowed() ? this.plan() : this.later();
      return;
    }
    if (prev.doc !== state.doc) {
      const { from, was, now } = changedBlocks(prev.doc, state.doc);
      // A block edited in place keeps what was measured of it (the gap
      // after it, which can't be measured if the next block isn't drawn).
      if (was - from === 1 && now - from === 1) {
        const size = this.sizes.get(prev.doc.child(from));
        if (size) this.sizes.set(state.doc.child(from), size);
      }
      const inside = this.shown.some(([a, b]) => from >= a && from < b && was <= b);
      // Blocks added or changed past the last block drawn (a document
      // still opening, a piece at a time): the rule that hides the rest
      // hides them too, so they are never laid out, and nothing is read
      // from the page or written to the rules for them. Only the space
      // kept for them is out, until an idle moment.
      const drawnTo = this.shown[this.shown.length - 1]?.[1] ?? 0;
      if (this.guesses && from >= drawnTo && drawnTo < prev.doc.childCount) {
        this.children = view.dom.childElementCount;
        this.later();
        return;
      }
      // What was drawn still is, where it has moved to (the rules count
      // children, so they are out by the blocks that came or went until
      // they are written again).
      this.shown = moved(this.shown, from, was, now);
      if (!inside) return this.plan(true, [from, Math.max(now, from + 1)]);
      if (now > from) this.shown = shownRanges(state.doc.childCount, [from, now], this.shown);
      if (now !== was) return this.plan(true);
    }
    // A widget between blocks came or went: the rules count children.
    if (view.dom.childElementCount !== this.children) return this.plan(true);
    if (!prev.selection.eq(state.selection)) {
      const count = state.doc.childCount;
      const ends = [state.selection.$anchor.index(0), state.selection.$head.index(0)].map((i) => Math.min(i, count - 1));
      if (ends.some((i) => !within(this.shown!, i))) this.plan();
    }
  }

  /** Have the block at `pos` drawn (before scrolling to it, or measuring
   *  in it). */
  reveal(pos: number) {
    if (!this.shown) return;
    const doc = this.view.state.doc;
    const i = Math.min(doc.resolve(Math.max(0, Math.min(pos, doc.content.size))).index(0), doc.childCount - 1);
    if (within(this.shown, i - 1) && within(this.shown, i) && within(this.shown, Math.min(i + 1, doc.childCount - 1))) return;
    this.pinned = i;
    this.plan();
  }

  /** Where the blocks are, drawn or not; null while everything is drawn
   *  (ask the blocks themselves). */
  /** Whether block `i` is drawn, without measuring anything (null: all are). */
  drawn(): ((i: number) => boolean) | null {
    const shown = this.shown;
    return shown && ((i) => within(shown, i));
  }

  places(): Places | null {
    const shown = this.shown;
    const found = shown && this.elements();
    if (!shown || !found) return null;
    const doc = this.view.state.doc;
    const tops = this.tops();
    // From a block that is drawn, where the first would be down the window.
    let known = -1;
    for (const [a, b] of shown) {
      for (let i = a; i < b && known < 0; i++) if (found.kids[i]!.offsetParent) known = i;
      if (known >= 0) break;
    }
    if (known < 0) return null;
    const start = found.kids[known]!.getBoundingClientRect().top - tops[known]!;
    return {
      drawn: (i) => within(shown, i),
      top: (i) => start + tops[Math.max(0, Math.min(i, doc.childCount))]!,
      size: (i) => this.sizeOf(doc.child(i)),
    };
  }

  destroy() {
    cancelIdle(this.idle);
    this.watch?.disconnect();
    this.look?.disconnect();
    document.fonts?.removeEventListener?.("loadingdone", this.fontsCame);
    this.root?.removeEventListener("scroll", this.scrolled);
    this.style.remove();
  }
}

/** Whether the document is laid out on pages (pagination.ts says so on the
 *  page's root; not imported, to keep this usable where there is no page).
 *  Pages are placed by measuring every block, so there all are drawn. */
const paged = () => document.documentElement.dataset.paged === "true" || document.documentElement.dataset.book === "true";

/** The whole document is kept drawn for a screen reader (Settings →
 *  Editor → Accessibility): a block that isn't drawn isn't in the page a
 *  screen reader reads, so its lists of headings and its reading from top
 *  to bottom would miss it. */
const wholeForReader = () => document.documentElement.dataset.wholeDocument === "true";

/** The estimate prototype is opt-in per editor open. The off switch stays live. */
export const cullingMode = () => {
  try {
    const mode = localStorage.getItem("simplesaurus-culling");
    if (mode === "off" || mode === "estimate") return mode;
  } catch { /* Storage can be unavailable. */ }
  return "measured";
};

const cullers = new WeakMap<EditorView, Culler>();
const open = new Set<Culler>();

/** Every block of every open document drawn, now, and measured again
 *  later: for a change to the layout, which measures them straight away
 *  (pagination.ts). */
export function drawEverything() {
  for (const c of open) c.drawAll();
}

/** Have the block at `pos` drawn, if it isn't: call before scrolling to it
 *  or measuring in it. */
export function reveal(view: EditorView, pos: number) {
  cullers.get(view)?.reveal(pos);
}

/** Draw every block and measure again: the text's size, font or layout changed. */
export function cullingForget(view: EditorView) {
  cullers.get(view)?.forget();
}

/** Where blocks are while some aren't drawn; null while they all are. For
 *  code that places things beside many blocks at once (the minimap, the
 *  cards in the margin): a block that isn't drawn can't be measured. */
/** Which blocks are drawn, for what marks the text and needn't mark what
 *  isn't on the page (find): null while every block is. Reads nothing
 *  from the page. */
export const drawnOf = (view: EditorView): ((i: number) => boolean) | null => cullers.get(view)?.drawn() ?? null;

export const placesOf = (view: EditorView): Places | null => cullers.get(view)?.places() ?? null;

/** Where `pos` is, in px down the window, if its block isn't drawn (the
 *  block's top, as last measured); null if it is drawn (ask the editor). */
export function farTop(view: EditorView, pos: number, places: Places | null = placesOf(view)): number | null {
  if (!places) return null;
  const doc = view.state.doc;
  const i = Math.min(doc.resolve(Math.max(0, Math.min(pos, doc.content.size))).index(0), doc.childCount - 1);
  return places.drawn(i) ? null : places.top(i);
}

/** How many times what is drawn has been chosen (for tests and speed checks). */
export const cullingPlans = (view: EditorView) => cullers.get(view)?.plans ?? 0;

export const cullingKey = new PluginKey("culling");

export const culling = $prose(
  () =>
    new Plugin({
      key: cullingKey,
      view(view) {
        const culler = new Culler(view);
        cullers.set(view, culler);
        open.add(culler);
        return {
          // (Before the editor scrolls to a new selection: its blocks are
          // drawn by then.)
          update: (v, prev) => culler.update(v, prev),
          destroy: () => {
            cullers.delete(view);
            open.delete(culler);
            culler.destroy();
          },
        };
      },
    }),
);
