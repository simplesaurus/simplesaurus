// The minimap (Settings → Editor → Minimap, or the ⋮ menu): a narrow strip
// at the right of the window, or the left, with a small picture of the whole
// document (headings, text, code, figures, tables) and a box over the part
// on screen. Press it to go there, drag the box, or turn the wheel over it.
// Marks along its outer edge: claims flagged by the uncited-claims check,
// notes, suggestions (clashes from a merge arrive as suggestions) and find
// results. Settings choose its side, its width, whether it has titles and
// marks, and whether it fades out when it isn't in use.
//
// Speed: off, it costs nothing (its plugin view has no update hook, and no
// listeners are added). On, it is never drawn while typing: a change only
// restarts a timer, and the picture is drawn 300 ms after the last one, when
// the window is idle, from the blocks' measured places onto a canvas. A long
// document is measured a slice at a time in idle moments.
//
// It duplicates the scrollbar, so it is hidden from screen readers and
// can't be focused; the keyboard loses nothing.

import { $prose } from "@milkdown/kit/utils";
import { placesOf } from "./culling";
import { Plugin, PluginKey, type EditorState, type PluginView } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { settings } from "./settings";
import { cancelIdle, whenIdle, type Deadline } from "./idle";
import { findFlags, isChecking } from "./claims-check";
import { collectItems } from "./review/model";
import { findMatches, findQueryOf } from "./find-replace";
import { pageRects } from "./pagination";
import { unlessResizing } from "./resizing";

// ---------------------------------------------------------------- shapes

export type Kind = "text" | "heading" | "list" | "quote" | "code" | "figure" | "table" | "maths" | "rule";

/** A top-level block as the minimap draws it. */
export interface Shape {
  pos: number;
  size: number;
  /** Which of the document's blocks it is, counting from 0. */
  index: number;
  kind: Kind;
  /** A heading's level (0 otherwise). */
  level: number;
  /** Characters of text, for the length of a paragraph's last line. */
  chars: number;
  /** A table's rows, header included. */
  rows: number;
  /** A heading's text. */
  label: string;
}

/** Box-drawing characters: a code block of them is a diagram. */
const BOX_DRAWING = /[─-╿]/;

function shapeOf(node: PMNode): Omit<Shape, "pos" | "size" | "index"> | null {
  const s = { level: 0, chars: 0, rows: 0, label: "" };
  switch (node.type.name) {
    case "heading": {
      const label = node.textContent.trim();
      return { ...s, kind: "heading", level: Number(node.attrs.level) || 1, label, chars: label.length };
    }
    case "code_block":
      return { ...s, kind: BOX_DRAWING.test(node.textContent) ? "figure" : "code" };
    case "table":
      return { ...s, kind: "table", rows: node.childCount };
    case "bullet_list":
    case "ordered_list":
      return { ...s, kind: "list", chars: node.textContent.length };
    case "blockquote":
      return { ...s, kind: "quote", chars: node.textContent.length };
    case "hr":
      return { ...s, kind: "rule" };
    case "image-block":
      return { ...s, kind: "figure" };
    case "math_block":
      return { ...s, kind: "maths" };
    case "html":
      return null;
    case "paragraph": {
      let html = 0;
      let image = 0;
      node.forEach((c) => {
        if (c.type.name === "html") html++;
        else if (c.type.name === "image") image++;
      });
      // Hidden blocks (the file's own details, kept in comments).
      if (html && html === node.childCount) return null;
      if (image && !node.textContent.trim()) return { ...s, kind: "figure" };
      return { ...s, kind: "text", chars: node.textContent.length };
    }
    default:
      return { ...s, kind: "text", chars: node.textContent.length };
  }
}

const shapeCache = new WeakMap<PMNode, Shape[]>();

/** What the minimap draws for each top-level block of `doc`, in order. */
export function shapesOf(doc: PMNode): Shape[] {
  const hit = shapeCache.get(doc);
  if (hit) return hit;
  const out: Shape[] = [];
  doc.forEach((node, pos, index) => {
    const s = shapeOf(node);
    if (s) out.push({ ...s, pos, size: node.nodeSize, index });
  });
  shapeCache.set(doc, out);
  return out;
}

// -------------------------------------------------------------- geometry

/** The largest the picture is drawn: a short document isn't blown up. */
export const MAX_SCALE = 0.15;
/** The widest the strip is, for each width in Settings. */
export const MINIMAP_WIDTHS = { small: 64, normal: 96, large: 136 } as const;
const MIN_WIDTH = 40;
/** Room left on each side of the strip. */
const GAP = 12;
/** Room kept clear under it for the citations corner button. */
const BOTTOM = 56;
/** The marks' lane at the strip's outer edge. */
const LANE = 4;

/** Minimap pixels per document pixel: the whole document fits the strip. */
export const fit = (scrollHeight: number, stripHeight: number) => (scrollHeight > 0 ? Math.min(MAX_SCALE, stripHeight / scrollHeight) : MAX_SCALE);

/** How tall the picture is: all the room there is, or less for a document
 *  short enough to be drawn at its cap. */
export const pictureHeight = (scrollHeight: number, room: number) => Math.min(room, Math.ceil(scrollHeight * fit(scrollHeight, room)));

/** The box over the part of the document on screen, in minimap pixels. */
export const viewBox = (scrollTop: number, clientHeight: number, scale: number) => ({ top: scrollTop * scale, height: clientHeight * scale });

export interface Geometry {
  scale: number;
  scrollHeight: number;
  clientHeight: number;
}

/** Where the document scrolls to when the box is held `grab` pixels below
 *  its top and the pointer is at `y`. */
export function scrollTopAt(y: number, grab: number, g: Geometry): number {
  const top = (y - grab) / g.scale;
  return Math.round(Math.max(0, Math.min(g.scrollHeight - g.clientHeight, top)));
}

/** The document y of position `pos`, in proportion along the block it's in. */
export function yAt(blocks: readonly { pos: number; size: number; top: number; height: number }[], pos: number): number {
  if (!blocks.length) return 0;
  let lo = 0;
  let hi = blocks.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (blocks[mid].pos <= pos) lo = mid;
    else hi = mid - 1;
  }
  const b = blocks[lo];
  const along = Math.max(0, Math.min(1, (pos - b.pos) / b.size));
  return b.top + b.height * along;
}

/** The strip's width given the room between the page and the scrollbar:
 *  narrower in a narrow window, none when it would crowd the page. */
export function stripWidth(free: number, max: number = MINIMAP_WIDTHS.normal): number {
  const w = Math.min(max, Math.floor(free - 2 * GAP));
  return w >= MIN_WIDTH ? w : 0;
}

/** Where things are across the window, in pixels from its left. */
export interface Across {
  /** The scroller's edges, and its scrollbar's width (at its right). */
  left: number;
  right: number;
  scrollbar: number;
  /** The page's edges, with the notes beside it. */
  pageLeft: number;
  pageRight: number;
}

/** The strip's width on `side` of the page, and how far it is from that
 *  side of the scroller: beside the scrollbar on the right, against the
 *  window's edge on the left. Width 0: no room there. */
export function stripPlace(side: "left" | "right", a: Across, max: number = MINIMAP_WIDTHS.normal): { width: number; inset: number } {
  const free = side === "left" ? a.pageLeft - a.left : a.right - a.scrollbar - a.pageRight;
  return { width: stripWidth(free, max), inset: GAP + (side === "left" ? 0 : a.scrollbar) };
}

/** The section a point of the document is in: the last heading at or
 *  above document y `y` (the first heading, above all of them). */
export function sectionAt(blocks: readonly { kind: Kind; label: string; top: number }[], y: number): string {
  let found = "";
  for (const b of blocks) {
    if (b.kind !== "heading" || !b.label) continue;
    if (b.top > y && found) break;
    found = b.label;
    if (b.top > y) break;
  }
  return found;
}

// --------------------------------------------------------------- drawing

interface Placed extends Shape {
  top: number;
  height: number;
  /** Across the text column, 0 to 1. */
  left: number;
  width: number;
  /** From the left of the pages and across, in pixels (paged layouts). */
  px: number;
  pw: number;
}

/** A sheet of paper, in document pixels from the left of the pages. */
interface Sheet {
  left: number;
  top: number;
  width: number;
  height: number;
}

type Mark = { from: number; to: number; kind: "claim" | "note" | "suggest" | "find" };

// (Safari, and so WebKitGTK, has no requestIdleCallback: idle.ts.)
const idle = (f: (deadline: Deadline) => void): number => whenIdle(f, { timeout: 1000 });

class Minimap {
  private strip = document.createElement("div");
  private canvas = document.createElement("canvas");
  private box = document.createElement("div");
  /** The section under the pointer, beside the strip. */
  private label = document.createElement("div");
  private root: HTMLElement;
  private timer = 0;
  private job = 0;
  private frame = 0;
  private placed: Placed[] = [];
  /** The pages, in a paged layout (null: one long column). */
  private sheets: Sheet[] | null = null;
  private geom: Geometry = { scale: MAX_SCALE, scrollHeight: 1, clientHeight: 1 };
  private drag: { grab: number; from: number; moved: boolean } | null = null;
  private ro: ResizeObserver;
  private dark = matchMedia("(prefers-color-scheme: dark)");
  private phone = matchMedia("(max-width: 600px)");

  constructor(private view: EditorView) {
    this.root = view.dom.closest<HTMLElement>(".editor-root")!;
    this.strip.className = "minimap";
    this.strip.setAttribute("aria-hidden", "true");
    this.box.className = "minimap-view";
    this.label.className = "minimap-label";
    this.label.hidden = true;
    this.strip.append(this.canvas, this.box);
    this.strip.hidden = true;
    (this.root.parentElement ?? this.root).append(this.strip, this.label);

    this.strip.addEventListener("pointerdown", this.press);
    this.strip.addEventListener("pointermove", this.move);
    this.strip.addEventListener("pointerup", this.release);
    this.strip.addEventListener("pointercancel", this.release);
    this.strip.addEventListener("pointerleave", this.unhover);
    this.strip.addEventListener("wheel", this.wheel, { passive: true });
    this.root.addEventListener("scroll", this.scrolled, { passive: true });
    this.strip.classList.toggle("fades", settings.minimapFade);
    window.addEventListener("simplesaurus:settings", this.schedule);
    this.dark.addEventListener("change", this.schedule);
    this.phone.addEventListener("change", this.schedule);
    this.ro = new ResizeObserver(() => unlessResizing(this.schedule));
    this.ro.observe(this.root);
    this.ro.observe(view.dom);
    this.schedule();
  }

  destroy() {
    clearTimeout(this.timer);
    clearTimeout(this.wake);
    cancelIdle(this.job);
    cancelAnimationFrame(this.frame);
    this.ro.disconnect();
    this.root.removeEventListener("scroll", this.scrolled);
    window.removeEventListener("simplesaurus:settings", this.schedule);
    this.dark.removeEventListener("change", this.schedule);
    this.phone.removeEventListener("change", this.schedule);
    this.strip.remove();
    this.label.remove();
  }

  /** The editor's state changed: redraw if the picture or its marks did. */
  changed(state: EditorState, prev: EditorState) {
    if (state.doc !== prev.doc || isChecking(state) !== isChecking(prev) || findQueryOf(state) !== findQueryOf(prev)) this.schedule();
  }

  /** Redraw once things have settled: 300 ms after the last change, when
   *  the window is idle. */
  schedule = () => {
    this.strip.classList.toggle("fades", settings.minimapFade);
    clearTimeout(this.timer);
    cancelIdle(this.job);
    this.timer = window.setTimeout(() => (this.job = idle(this.redraw)), 300);
  };

  private redraw = (deadline: { timeRemaining: () => number }) => {
    if (this.view.isDestroyed) return;
    if (!this.place()) return;
    const state = this.view.state;
    const shapes = shapesOf(state.doc);
    const placed: Placed[] = [];
    let i = 0;
    const pm = this.view.dom;
    // A slice at a time, in idle moments: a long document doesn't hold the
    // window up. A change meanwhile starts it again (schedule).
    const slice = (d: { timeRemaining: () => number }) => {
      if (this.view.isDestroyed || this.view.state.doc !== state.doc) return;
      const rr = this.root.getBoundingClientRect();
      const top0 = this.root.scrollTop - rr.top;
      const pr = pm.getBoundingClientRect();
      const cs = getComputedStyle(pm);
      const colLeft = pr.left + parseFloat(cs.paddingLeft);
      const colWidth = Math.max(1, pr.width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight));
      const places = placesOf(this.view);
      const rects = pageRects(this.view);
      const pagesLeft = rects?.length ? Math.min(...rects.map((r) => r.left)) : colLeft;
      for (; i < shapes.length; i++) {
        if (i % 32 === 0 && d.timeRemaining() < 2 && i) {
          this.job = idle(slice);
          return;
        }
        const s = shapes[i];
        if (!s) continue;
        // A block far from the screen isn't drawn (culling.ts): it goes
        // where it was last measured to be.
        const far = places && !places.drawn(s.index) ? places.size(s.index) : null;
        let r: { top: number; left: number; width: number; height: number };
        if (far) r = { top: places!.top(s.index), left: pr.left + pm.clientLeft + far.x, width: far.w, height: far.h };
        else {
          const dom = this.view.nodeDOM(s.pos);
          if (!(dom instanceof HTMLElement)) continue;
          r = dom.getBoundingClientRect();
        }
        if (!r.height) continue;
        placed.push({
          ...s,
          top: r.top + top0,
          height: r.height,
          left: Math.max(0, Math.min(1, (r.left - colLeft) / colWidth)),
          width: Math.max(0.02, Math.min(1, r.width / colWidth)),
          px: r.left - pagesLeft,
          pw: r.width,
        });
      }
      this.placed = placed;
      this.sheets = rects?.length ? rects.map((r) => ({ left: r.left - pagesLeft, top: r.top + top0, width: r.width, height: r.height })) : null;
      this.paint(state, colWidth, parseFloat(getComputedStyle(pm).lineHeight) || 24, parseFloat(cs.fontSize) || 16);
    };
    slice(deadline);
  };

  /** Where the strip goes: beside the scrollbar, in the room right of the
   *  page (and of the notes beside it). False when there's no room. */
  private place(): boolean {
    const root = this.root;
    const host = this.strip.parentElement!;
    const rr = root.getBoundingClientRect();
    const hr = host.getBoundingClientRect();
    // The pages' right edge: in book layout the right-hand pages are moved
    // beside the left ones, outside the editor's own box.
    const rects = pageRects(this.view);
    const page = this.view.dom.getBoundingClientRect();
    let right = rects?.length ? Math.max(...rects.map((r) => r.right)) : page.right;
    const pageLeft = rects?.length ? Math.min(...rects.map((r) => r.left)) : page.left;
    const margin = root.querySelector<HTMLElement>(".review-margin:not(.drawer)");
    if (margin?.querySelector(".rcard")) right = Math.max(right, margin.getBoundingClientRect().right);
    const scrollbar = root.offsetWidth - root.clientWidth;
    // Two pages side by side (book) or a page wider than the window: no room.
    // (Not when the pages are scaled down to fit: then nothing scrolls sideways.)
    const sideways = root.scrollWidth > root.clientWidth + 1 && getComputedStyle(root).overflowX !== "hidden";
    const side = settings.minimapSide;
    const at = stripPlace(side, { left: rr.left, right: rr.right, scrollbar, pageLeft, pageRight: right }, MINIMAP_WIDTHS[settings.minimapSize]);
    const w = this.phone.matches || sideways ? 0 : at.width;
    this.strip.hidden = !w;
    this.strip.dataset.side = side;
    if (!w) return false;
    const bar = root.querySelector<HTMLElement>(".milkdown-top-bar")?.offsetHeight ?? 0;
    const top = rr.top - hr.top + bar + GAP;
    const bottom = hr.bottom - rr.bottom + BOTTOM;
    const edge = side === "left" ? { left: `${rr.left - hr.left + at.inset}px`, right: "" } : { right: `${hr.right - rr.right + at.inset}px`, left: "" };
    Object.assign(this.strip.style, { ...edge, top: `${top}px`, bottom: `${bottom}px`, height: "", width: `${w}px` });
    return true;
  }

  private paint(state: EditorState, colWidth: number, lineHeight: number, fontSize: number) {
    const W = this.strip.clientWidth;
    // (All the height there is: `place` has just let the strip have it.)
    const room = this.strip.clientHeight;
    if (!W || !room) return;
    const scrollHeight = this.root.scrollHeight;
    // The whole document fits the strip's height; with pages, the pages
    // (one, or two side by side in book layout) fill its width.
    const sheets = this.sheets;
    const pagesWidth = sheets ? Math.max(...sheets.map((p) => p.left + p.width)) : 0;
    const scale = fit(scrollHeight, room);
    // The strip is as tall as its picture: beneath a short document's, the
    // window is the document's to press and scroll.
    const H = pictureHeight(scrollHeight, room);
    this.strip.style.height = `${H}px`;
    this.geom = { scale, scrollHeight, clientHeight: this.root.clientHeight };
    const dpr = window.devicePixelRatio || 1;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    const ctx = this.canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const css = getComputedStyle(this.strip);
    const colour = (name: string) => css.getPropertyValue(name).trim() || "#888";
    const c = {
      heading: colour("--mm-heading"),
      text: colour("--mm-text"),
      block: colour("--mm-block"),
      figure: colour("--mm-figure"),
      title: colour("--mm-title"),
      sheet: colour("--mm-sheet"),
    };
    // The marks' lane is at the outer edge: the picture is beside it.
    const onLeft = settings.minimapSide === "left";
    const x0 = onLeft ? LANE + 4 : 3;
    const textW = W - LANE - 7;
    // Paged: across, the pages stretched to the strip; everything where it
    // is on its page, margins included.
    const ox = onLeft ? LANE + 2 : 1;
    const across = sheets ? (W - LANE - 3) / pagesWidth : 0;
    const xOf = (b: Placed) => (sheets ? ox + b.px * across : x0 + b.left * textW);
    const wOf = (b: Placed) => (sheets ? Math.max(1, b.pw * across) : Math.max(2, b.width * textW));
    const line = lineHeight * scale;
    // Characters on a full line of text, for the length of the last one.
    const perLine = Math.max(10, colWidth / (fontSize * 0.5));
    // Soft, rounded shapes in a few tints: a quiet picture of the page.
    // Section names show on hover (the label), not in the picture.
    /** Rows kept clear for titles: shapes are drawn around them. */
    let bands: (readonly [number, number])[] = [];
    const pill = (x: number, y: number, w: number, h: number, r = Math.min(h / 2, 2)) => {
      if (w <= 0 || h <= 0) return;
      // The parts of [y, y + h] outside every band.
      let parts: [number, number][] = [[y, y + h]];
      for (const [a, z] of bands) parts = parts.flatMap(([p, q]): [number, number][] => (q <= a || p >= z ? [[p, q]] : [...(p < a ? [[p, a]] : []), ...(q > z ? [[z, q]] : [])] as [number, number][]));
      for (const [p, q] of parts) {
        if (q - p < 0.8) continue;
        ctx.beginPath();
        if (ctx.roundRect) ctx.roundRect(x, p, w, q - p, Math.max(0, Math.min(r, w / 2, (q - p) / 2)));
        else ctx.rect(x, p, w, q - p);
        ctx.fill();
      }
    };

    // Main sections' titles (Settings → Editor → Minimap), where there's room for
    // them to read. Chosen first: the lines they'd sit on are left out.
    const titles = new Map<Placed, { text: string; mid: number; size: number }>();
    const font = (b: Placed, size: number) => `${b.level === 1 ? 600 : 500} ${size}px ${css.fontFamily}`;
    // Room for a title: the text column, or a page.
    const titleW = sheets ? Math.min(textW, Math.min(...sheets.map((p) => p.width)) * across * 0.86) : textW;
    if (settings.minimapTitles && titleW >= 56) {
      let free = 0;
      for (const b of this.placed) {
        if (b.kind !== "heading" || b.level > 2 || !b.label) continue;
        const size = b.level === 1 ? 10 : 9.5;
        // Kept inside the strip: a title at the very top would start above it.
        const mid = Math.max(size / 2 + 1, (b.top + b.height / 2) * scale);
        if (mid - size / 2 < free) continue;
        ctx.font = font(b, size);
        let text = b.label;
        if (ctx.measureText(text).width > titleW) {
          while (text.length > 1 && ctx.measureText(`${text}…`).width > titleW) text = text.slice(0, -1);
          text = `${text.trimEnd()}…`;
        }
        titles.set(b, { text, mid, size });
        free = mid + size / 2 + 4;
      }
    }
    bands = [...titles.values()].map((t) => [t.mid - t.size / 2 - 2, t.mid + t.size / 2 + 2] as const);

    // The sheets, under everything.
    if (sheets) {
      ctx.fillStyle = c.sheet;
      // A clear gap between sheets, however small the real one is drawn.
      const gap = 1;
      for (const p of sheets) {
        const x = ox + p.left * across;
        const y = p.top * scale + gap / 2;
        const w = p.width * across;
        const h = Math.max(1, p.height * scale - gap);
        ctx.globalAlpha = 1;
        ctx.fillStyle = c.sheet;
        ctx.fillRect(x, y, w, h);
        // Its edge, kept out of titles' rows like everything else.
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = c.block;
        pill(x, y, w, 1, 0);
        pill(x, y + h - 1, w, 1, 0);
        pill(x, y, 1, h, 0);
        pill(x + w - 1, y, 1, h, 0);
      }
    }

    for (const b of this.placed) {
      const y = b.top * scale;
      const h = Math.max(1, b.height * scale);
      const x = xOf(b);
      const w = wOf(b);
      ctx.globalAlpha = 1;
      switch (b.kind) {
        case "heading": {
          if (titles.has(b)) break;
          // A short accent mark, longer and bolder for a higher heading.
          ctx.fillStyle = c.heading;
          ctx.globalAlpha = b.level <= 2 ? 0.9 : 0.55;
          const hh = b.level === 1 ? 3 : b.level === 2 ? 2.5 : 2;
          const hw = Math.min(w * (b.level <= 2 ? 0.7 : 0.5), Math.max(8, (b.chars / perLine) * textW * 1.6));
          pill(x, y + Math.max(0, (h - hh) / 2), hw, hh);
          break;
        }
        case "text":
        case "list":
        case "quote": {
          ctx.fillStyle = c.text;
          ctx.globalAlpha = line >= 3 ? 0.32 : 0.24;
          const indent = b.kind === "list" ? Math.min(5, w * 0.07) : b.kind === "quote" ? 5 : 0;
          if (b.kind === "quote") pill(x, y, 1.5, h, 1);
          // A line per line of text where they're far enough apart to see;
          // else fine lines at a steady spacing, so a long passage reads as
          // text rather than a slab.
          const pitch = line >= 3 ? line : 3;
          const n = Math.max(1, Math.round(h / pitch));
          const last = line >= 3 ? (b.chars % perLine) / perLine || 1 : 0.6;
          const lh = Math.max(1, Math.min(2, pitch * 0.4));
          for (let k = 0; k < n; k++) {
            const lw = (w - indent) * (k === n - 1 ? Math.max(0.2, last) : 0.97);
            pill(x + indent, y + k * pitch + (pitch - lh) / 2, lw, lh);
          }
          break;
        }
        case "code":
        case "table":
          ctx.fillStyle = c.block;
          ctx.globalAlpha = 0.14;
          pill(x, y, w, h, 3);
          break;
        case "figure":
          ctx.fillStyle = c.figure;
          ctx.globalAlpha = 0.16;
          pill(x, y, w, h, 3);
          break;
        case "maths":
          ctx.fillStyle = c.figure;
          ctx.globalAlpha = 0.4;
          pill(x + w * 0.3, y + h * 0.3, w * 0.4, Math.max(1.5, h * 0.4));
          break;
        case "rule":
          ctx.fillStyle = c.block;
          ctx.globalAlpha = 0.25;
          pill(x + w * 0.2, y + h / 2, w * 0.6, 1, 0.5);
          break;
      }
    }

    ctx.textBaseline = "middle";
    ctx.fillStyle = c.title;
    for (const [b, t] of titles) {
      ctx.font = font(b, t.size);
      ctx.globalAlpha = b.level === 1 ? 0.9 : 0.72;
      ctx.fillText(t.text, sheets ? xOf(b) : x0, t.mid);
    }

    // Marks, in the lane at the right edge.
    const marks = settings.minimapMarks ? this.marks(state) : [];
    const laneX = onLeft ? 1 : W - LANE;
    const MARK = { claim: colour("--mm-claim"), note: colour("--mm-note"), suggest: colour("--mm-suggest"), find: colour("--mm-find") };
    ctx.globalAlpha = 1;
    bands = [];
    for (const m of marks) {
      const a = yAt(this.placed, m.from) * scale;
      const b = yAt(this.placed, m.to) * scale;
      ctx.fillStyle = MARK[m.kind];
      pill(laneX, Math.min(a, H - 3), LANE - 1, Math.max(3, b - a), 1.5);
    }
    this.showBox();
  }

  /** What's worth jumping to, at most a few thousand. */
  private marks(state: EditorState): Mark[] {
    const out: Mark[] = [];
    for (const i of collectItems(state.doc)) out.push({ from: i.from, to: i.to, kind: i.kind === "note" ? "note" : "suggest" });
    if (isChecking(state)) for (const f of findFlags(state.doc)) out.push({ from: f.from, to: f.to, kind: "claim" });
    for (const m of findMatches(state).slice(0, 2000)) out.push({ from: m.from, to: m.to, kind: "find" });
    return out.slice(0, 5000);
  }

  // ------------------------------------------------------------ the box

  /** Until when a minimap that fades stays in sight after a scroll. */
  private wake = 0;

  private scrolled = () => {
    if (settings.minimapFade) {
      this.strip.classList.add("awake");
      clearTimeout(this.wake);
      this.wake = window.setTimeout(() => this.strip.classList.remove("awake"), 1200);
    }
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.showBox());
  };

  private showBox() {
    if (this.strip.hidden) return;
    const { top, height } = viewBox(this.root.scrollTop, this.geom.clientHeight, this.geom.scale);
    this.box.style.height = `${Math.max(8, height)}px`;
    this.box.style.transform = `translateY(${top}px)`;
  }

  private yOf = (e: PointerEvent | WheelEvent) => e.clientY - this.canvas.getBoundingClientRect().top;

  private press = (e: PointerEvent) => {
    if (e.button !== 0) return;
    // Keeps the cursor, and the keyboard, in the document.
    e.preventDefault();
    this.geom = { ...this.geom, scrollHeight: this.root.scrollHeight, clientHeight: this.root.clientHeight };
    const y = this.yOf(e);
    const box = viewBox(this.root.scrollTop, this.geom.clientHeight, this.geom.scale);
    const inBox = y >= box.top && y <= box.top + Math.max(8, box.height);
    const grab = inBox ? y - box.top : box.height / 2;
    if (!inBox) {
      const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
      this.root.scrollTo({ top: scrollTopAt(y, grab, this.geom), behavior: smooth ? "smooth" : "auto" });
    }
    this.strip.setPointerCapture(e.pointerId);
    this.strip.classList.add("dragging");
    this.drag = { grab, from: y, moved: false };
  };

  private move = (e: PointerEvent) => {
    this.hover(e);
    if (!this.drag) return;
    const y = this.yOf(e);
    if (!this.drag.moved && Math.abs(y - this.drag.from) < 3) return;
    this.drag.moved = true;
    this.root.scrollTop = scrollTopAt(y, this.drag.grab, this.geom);
  };

  private release = (e: PointerEvent) => {
    if (!this.drag) return;
    this.drag = null;
    this.strip.classList.remove("dragging");
    if (this.strip.hasPointerCapture(e.pointerId)) this.strip.releasePointerCapture(e.pointerId);
  };

  /** Name the section under the pointer, level with it, left of the strip. */
  private hover(e: PointerEvent) {
    if (e.pointerType !== "mouse") return this.unhover();
    const y = this.yOf(e);
    const text = sectionAt(this.placed, y / this.geom.scale);
    if (!text) return this.unhover();
    if (this.label.textContent !== text) this.label.textContent = text;
    const host = this.strip.parentElement!.getBoundingClientRect();
    const sr = this.strip.getBoundingClientRect();
    // Beside the strip, on the page's side of it.
    if (settings.minimapSide === "left") Object.assign(this.label.style, { left: `${sr.right - host.left + 6}px`, right: "" });
    else Object.assign(this.label.style, { right: `${host.right - sr.left + 6}px`, left: "" });
    this.label.style.top = `${sr.top - host.top + Math.max(0, Math.min(sr.height - 20, y - 10))}px`;
    this.label.hidden = false;
  }

  private unhover = () => {
    if (!this.label.hidden) this.label.hidden = true;
  };

  private wheel = (e: WheelEvent) => {
    const by = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? this.root.clientHeight : 1;
    this.root.scrollBy({ top: e.deltaY * by, left: 0 });
  };
}

// ------------------------------------------------------------ the plugin

/** The open editor's minimap hook, switched by `syncMinimap`. */
let current: { view: EditorView; hook: PluginView; map: Minimap | null } | null = null;

/** Shows or hides the open document's minimap to match the setting. Off,
 *  the plugin view has no `update`, so ProseMirror doesn't call it. */
export function syncMinimap() {
  const c = current;
  if (!c || c.view.isDestroyed) return;
  if (settings.minimap && !c.map && c.view.dom.closest(".editor-root")) {
    const map = new Minimap(c.view);
    c.map = map;
    c.hook.update = (view, prev) => map.changed(view.state, prev);
  } else if (settings.minimap && c.map) {
    // Shown already: a setting of its own changed (its side, its titles).
    c.map.schedule();
  } else if (!settings.minimap && c.map) {
    c.map.destroy();
    c.map = null;
    delete c.hook.update;
  }
}

export const minimap = $prose(
  () =>
    new Plugin({
      key: new PluginKey("minimap"),
      view(view) {
        const hook: PluginView = {
          destroy() {
            if (current?.hook !== hook) return;
            current.map?.destroy();
            current = null;
          },
        };
        current = { view, hook, map: null };
        syncMinimap();
        return hook;
      },
    }),
);

window.addEventListener("simplesaurus:minimap", syncMinimap);
