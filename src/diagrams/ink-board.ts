// The paper you draw on (the Drawing window: drawing-dialog.ts).
//
// What draws and what moves the paper:
//   - with no pen, one finger draws and two move and zoom;
//   - once a pen has been near the screen, only the pen draws: one finger
//     (or a resting palm) does nothing, and two still move and zoom;
//   - a mouse draws. Ctrl, Space or the middle button held moves the paper,
//     the wheel scrolls it, and Ctrl with the wheel (a trackpad's pinch is
//     the same to a page) zooms.
//
// WebKitGTK calls a pen a mouse, with no pressure: it draws, at one width,
// and `penSeen` is for whatever learns of the pen another way.

import { HIGHLIGHT_OPACITY, inOrder, inkCurves, simplify, touches, type Ink, type InkPoint, type InkStroke, type InkTool } from "./ink";
import { fit, held, moved, pinched, toPaper, zoomed, type InkView, type Spot } from "./ink-view";

/** A pen has been used since the app started. */
let pen = false;
export const penSeen = () => void (pen = true);
export const penPresent = () => pen;
/** For tests. */
export const forgetPen = () => void (pen = false);

export interface BoardTool {
  tool: InkTool | "eraser";
  colour: string;
  width: number;
}

export interface InkBoard {
  el: HTMLElement;
  strokes: () => InkStroke[];
  undo: () => void;
  redo: () => void;
  clear: () => void;
  canUndo: () => boolean;
  canRedo: () => boolean;
  /** Make the paper `by` units taller (a new line's worth of room). */
  taller: (by: number) => void;
  height: () => number;
  zoom: (by: number) => void;
  /** The whole paper in the window again. */
  fit: () => void;
  /** Draw everything again (the theme changed). */
  redraw: () => void;
  destroy: () => void;
}

interface State {
  strokes: InkStroke[];
  height: number;
}

/** The rubber's radius on screen, in pixels. */
const RUBBER = 10;
/** WebKitGTK follows a finger's tap with a mouse's press in the same place:
 *  within this long (ms) and this far (pixels), a press is the tap again. */
const ECHO_TIME = 500;
const ECHO_FAR = 24;
/** The pen's own rubber end, as pointer events say it. */
const ERASER_BUTTON = 32;

export function inkBoard(o: { ink: Ink; tool: () => BoardTool; colour: (name: string) => string; onChange: () => void }): InkBoard {
  const root = document.createElement("div");
  root.className = "ink-board";
  root.tabIndex = 0;
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", "Drawing area");
  const canvas = document.createElement("canvas");
  // The stroke being drawn is on a canvas of its own, so a long drawing
  // isn't drawn again for every move of the pen.
  const live = document.createElement("canvas");
  root.append(canvas, live);

  const width = o.ink.width;
  let now: State = { strokes: o.ink.strokes, height: o.ink.height };
  let past: State[] = [];
  let future: State[] = [];
  const paper = () => ({ width, height: now.height });
  let box = { width: 0, height: 0 };
  let view: InkView = { x: 0, y: 0, k: 1 };
  /** The paper is as it fits: it is fitted again when the window changes. */
  let fitted = true;

  // ------------------------------------------------------------- drawing it

  const contextOf = (c: HTMLCanvasElement) => {
    const g = c.getContext("2d");
    if (!g) return null;
    const ratio = window.devicePixelRatio || 1;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.setTransform(ratio * view.k, 0, 0, ratio * view.k, ratio * view.x, ratio * view.y);
    g.lineCap = "round";
    g.lineJoin = "round";
    return g;
  };
  const ink = (g: CanvasRenderingContext2D, stroke: InkStroke) => {
    g.strokeStyle = o.colour(stroke.colour);
    g.globalAlpha = stroke.tool === "highlighter" ? HIGHLIGHT_OPACITY : 1;
    // One path for each run of the same width: a highlighter's stroke drawn
    // in pieces would be darker where they meet.
    let at: number | null = null;
    for (const c of inkCurves(stroke)) {
      if (c.width !== at) {
        if (at !== null) g.stroke();
        g.beginPath();
        g.lineWidth = at = c.width;
        g.moveTo(c.from.x, c.from.y);
      }
      // A canvas draws nothing for a line of no length: a dot is given a little.
      const dot = c.from.x === c.to.x && c.from.y === c.to.y ? 0.1 : 0;
      g.quadraticCurveTo(c.by.x, c.by.y, c.to.x + dot, c.to.y);
    }
    if (at !== null) g.stroke();
    g.globalAlpha = 1;
  };
  const drawAll = () => {
    const g = contextOf(canvas);
    if (!g) return;
    const css = getComputedStyle(root);
    g.fillStyle = css.getPropertyValue("--page").trim() || "#ffffff";
    g.fillRect(0, 0, width, now.height);
    g.strokeStyle = css.getPropertyValue("--border").trim() || "#dadce0";
    g.lineWidth = 1 / view.k;
    g.strokeRect(0, 0, width, now.height);
    for (const s of inOrder(now.strokes)) ink(g, s);
  };
  let asked = 0;
  const redraw = () => {
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      drawAll();
      drawLive();
    });
  };
  const look = (to: InkView, fits = false) => {
    view = held(to, box, paper());
    fitted = fits;
    redraw();
  };
  const fitAgain = () => look(fit(box, paper()), true);

  const resize = () => {
    const r = root.getBoundingClientRect();
    if (r.width === box.width && r.height === box.height) return;
    box = { width: r.width, height: r.height };
    const ratio = window.devicePixelRatio || 1;
    for (const c of [canvas, live]) {
      c.width = Math.round(r.width * ratio);
      c.height = Math.round(r.height * ratio);
    }
    look(fitted ? fit(box, paper()) : view, fitted);
    // Now, not next frame: a canvas given a new size is empty until drawn.
    drawAll();
    drawLive();
  };
  const watch = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;

  // --------------------------------------------------------------- changing it

  const change = (to: State) => {
    past.push(now);
    future = [];
    now = to;
    redraw();
    o.onChange();
  };
  const step = (from: State[], onto: State[]) => {
    const to = from.pop();
    if (!to) return;
    onto.push(now);
    now = to;
    view = held(view, box, paper());
    redraw();
    o.onChange();
  };

  // ---------------------------------------------------------------- pointers

  /** What is going on: a stroke, a rubbing out, or the paper being moved. */
  type Doing =
    | { kind: "draw"; id: number; touch: boolean; stroke: InkStroke }
    | { kind: "erase"; id: number; touch: boolean; before: State }
    | { kind: "move"; id: number; at: Spot };
  let doing: Doing | null = null;
  /** The fingers on the screen, where each is. */
  const fingers = new Map<number, Spot>();
  /** Two fingers have moved the paper: the one lifted last draws nothing. */
  let navigated = false;
  let space = false;
  /** Where and when a finger last lifted. */
  let lifted: { at: Spot; time: number } | null = null;
  const echo = (e: PointerEvent) => {
    if (e.pointerType !== "mouse" || !lifted || e.timeStamp - lifted.time > ECHO_TIME) return false;
    const at = spot(e);
    return Math.hypot(at.x - lifted.at.x, at.y - lifted.at.y) < ECHO_FAR;
  };

  const spot = (e: MouseEvent): Spot => {
    const r = root.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  const pointOf = (e: PointerEvent): InkPoint => {
    const p = toPaper(view, spot(e));
    const point: InkPoint = { x: Math.min(width, Math.max(0, p.x)), y: Math.min(now.height, Math.max(0, p.y)) };
    if (e.pointerType === "pen") point.p = Math.round(e.pressure * 100);
    return point;
  };
  const drawLive = () => {
    const g = contextOf(live);
    if (g && doing?.kind === "draw") ink(g, doing.stroke);
  };
  const erase = (e: PointerEvent) => {
    const at = toPaper(view, spot(e));
    const left = now.strokes.filter((s) => !touches(s, at, RUBBER / view.k));
    if (left.length === now.strokes.length) return;
    now = { ...now, strokes: left };
    redraw();
  };
  /** Stop, leaving no trace: a second finger came down, or the system took over. */
  const abandon = () => {
    if (doing?.kind === "erase") now = doing.before;
    doing = null;
    redraw();
  };
  const pair = (): [Spot, Spot] | null => {
    const [a, b] = [...fingers.values()];
    return a && b ? [a, b] : null;
  };

  const down = (e: PointerEvent) => {
    const touch = e.pointerType === "touch";
    if (e.pointerType === "pen") penSeen();
    e.preventDefault();
    root.focus({ preventScroll: true });
    if (echo(e)) return;
    if (touch) {
      fingers.set(e.pointerId, spot(e));
      if (fingers.size >= 2) {
        // Not while a pen is drawing: that is the hand holding it.
        if (doing && !(doing.kind !== "move" && doing.touch)) return;
        abandon();
        navigated = true;
        return;
      }
      if (penPresent() || navigated) return;
    }
    // The pen takes over from a palm that touched first.
    if (doing && !(e.pointerType === "pen" && doing.kind !== "move" && doing.touch)) return;
    if (doing) abandon();
    try {
      root.setPointerCapture(e.pointerId);
    } catch {
      /* it has gone already */
    }
    const mouse = e.pointerType === "mouse";
    if (mouse && (e.button === 1 || (e.button === 0 && (e.ctrlKey || e.metaKey || space)))) {
      doing = { kind: "move", id: e.pointerId, at: spot(e) };
      root.classList.add("moving");
      return;
    }
    const rubber = !!(e.buttons & ERASER_BUTTON);
    if (e.button !== 0 && !rubber) return;
    const t = o.tool();
    if (rubber || t.tool === "eraser") {
      doing = { kind: "erase", id: e.pointerId, touch, before: now };
      erase(e);
    } else {
      doing = { kind: "draw", id: e.pointerId, touch, stroke: { tool: t.tool, colour: t.colour, width: t.width, points: [pointOf(e)] } };
      drawLive();
    }
  };

  const move = (e: PointerEvent) => {
    if (e.pointerType === "pen") penSeen();
    if (fingers.has(e.pointerId)) {
      const was = pair();
      fingers.set(e.pointerId, spot(e));
      const is = pair();
      if (was && is && !doing) return look(pinched(view, was, is, box, paper()));
    }
    if (!doing || doing.id !== e.pointerId) return;
    if (doing.kind === "move") {
      const to = spot(e);
      look(moved(view, to.x - doing.at.x, to.y - doing.at.y));
      doing.at = to;
      return;
    }
    // Every place the pen was since the last event, not only where it is.
    const all = e.getCoalescedEvents?.() ?? [];
    for (const each of all.length ? all : [e]) {
      if (doing.kind === "erase") erase(each);
      else doing.stroke.points.push(pointOf(each));
    }
    if (doing.kind === "draw") drawLive();
  };

  const up = (e: PointerEvent) => {
    if (e.pointerType === "touch") lifted = { at: spot(e), time: e.timeStamp };
    fingers.delete(e.pointerId);
    if (!fingers.size) navigated = false;
    if (!doing || doing.id !== e.pointerId) return;
    const was = doing;
    doing = null;
    root.classList.remove("moving");
    if (e.type === "pointercancel") {
      doing = was;
      return abandon();
    }
    if (was.kind === "draw") change({ ...now, strokes: [...now.strokes, { ...was.stroke, points: simplify(was.stroke.points) }] });
    else if (was.kind === "erase" && now !== was.before) {
      const after = now;
      now = was.before;
      change(after);
    }
  };

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.height : 1;
    if (e.ctrlKey || e.metaKey) return look(zoomed(view, spot(e), Math.exp((-e.deltaY * unit) / 300), box, paper()));
    const [dx, dy] = e.shiftKey && !e.deltaX ? [e.deltaY, 0] : [e.deltaX, e.deltaY];
    look(moved(view, -dx * unit, -dy * unit));
  };

  const key = (e: KeyboardEvent) => {
    if (e.key !== " ") return;
    space = e.type === "keydown";
    root.classList.toggle("can-move", space);
    e.preventDefault();
  };
  const letGo = () => {
    space = false;
    root.classList.remove("can-move");
  };

  root.addEventListener("pointerdown", down);
  root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", up);
  root.addEventListener("pointercancel", up);
  root.addEventListener("wheel", wheel, { passive: false });
  root.addEventListener("contextmenu", (e) => e.preventDefault());
  root.addEventListener("keydown", key);
  root.addEventListener("keyup", key);
  root.addEventListener("blur", letGo);
  watch?.observe(root);

  return {
    el: root,
    strokes: () => now.strokes,
    undo: () => step(past, future),
    redo: () => step(future, past),
    clear: () => now.strokes.length && change({ ...now, strokes: [] }),
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    taller: (by) => {
      change({ ...now, height: now.height + by });
      if (fitted) fitAgain();
    },
    height: () => now.height,
    zoom: (by) => look(zoomed(view, { x: box.width / 2, y: box.height / 2 }, by, box, paper())),
    fit: fitAgain,
    redraw,
    destroy: () => {
      watch?.disconnect();
      if (asked) cancelAnimationFrame(asked);
      past = future = [];
    },
  };
}
