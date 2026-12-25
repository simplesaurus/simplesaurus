// The paper you draw on (the Drawing window: drawing-dialog.ts). It has no
// edges: the drawing is cut to its ink when it goes in (ink.ts cropInk).
//
// What draws and what moves the paper:
//   - with no pen, one finger draws and two put down together move and
//     zoom. A hand resting on the screen comes down before or after the
//     finger, not with it, and doesn't stop it writing;
//   - once a pen has been near the screen, only the pen draws: one finger
//     (or a resting palm) does nothing, and two still move and zoom;
//   - a mouse draws. Ctrl, Space or the middle button held moves the paper,
//     the wheel scrolls it, and Ctrl with the wheel (a trackpad's pinch is
//     the same to a page) zooms.
//
// WebKitGTK calls a pen a mouse, with no pressure: it draws, at one width,
// and `penSeen` is for whatever learns of the pen another way.

import { CAPITALS, HIGHLIGHT_OPACITY, inkBounds, inOrder, LINE, linesFor, MOST_LINES, SHEET, SMALL, TAILS, inkCurves, simplify, touches, type Ink, type InkPoint, type InkStroke, type InkTool } from "./ink";
import { fit, keptIn, moved, pinched, START, toPaper, zoomed, type InkView, type Spot } from "./ink-view";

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
  zoom: (by: number) => void;
  /** How many ruled lines are written on, the last of them down to where
   *  the writing goes (0: dotted paper, for a diagram). */
  lines: () => number;
  /** All that is drawn in the window again. */
  fit: () => void;
  /** Draw everything again (the theme changed). */
  redraw: () => void;
  destroy: () => void;
}

/** The rubber's radius on screen, in pixels. */
const RUBBER = 10;
/** WebKitGTK follows a finger's tap with a mouse's press in the same place:
 *  within this long (ms) and this far (pixels), a press is the tap again. */
const ECHO_TIME = 500;
const ECHO_FAR = 24;
/** Two fingers this close in time (ms) came down together, to move the
 *  paper, unless the first has gone further (pixels) by then: it is drawing. */
const TOGETHER = 250;
const SETTLED = 24;
/** A touch that has gone no further than this is resting, not drawing. */
const RESTING = 10;
/** Two fingers that came down apart move the paper after all when, this soon
 *  after the second, both have gone this far, neither twice as far as the
 *  other. (A hand resting while a finger writes stays about where it is, or
 *  slides less than this.) */
const ALONG_TIME = 600;
const ALONG = 30;
/** The space between the paper's dots, in the drawing's units, and the least
 *  there may be on screen, in pixels. */
const DOT_GAP = 40;
const DOT_LEAST = 12;
/** The most pixels a side of the dots' tile has, however far zoomed in. */
const MOST_TILE = 1200;
/** Handwriting's page: its margins, in the drawing's units; the space round
 *  it, in pixels; the lines it has past the last one written on, so there is
 *  always somewhere to go on; and the most it starts with (a tall sheet of
 *  paper's). */
const EDGE = 170;
const ROUND = 14;
const SPARE = 3;
const SHEET_LINES = 45;
/** The pen's own rubber end, as pointer events say it. */
const ERASER_BUTTON = 32;

export function inkBoard(o: { ink: Ink; tool: () => BoardTool; colour: (name: string) => string; onChange: () => void; onZoom?: (percent: number) => void; /** Show how tall letters are on ruled lines. */ guides?: () => boolean }): InkBoard {
  const root = document.createElement("div");
  root.className = "ink-board";
  root.tabIndex = 0;
  root.setAttribute("role", "img");
  root.setAttribute("aria-label", "Drawing area");
  const canvas = document.createElement("canvas");
  // The stroke being drawn is on a canvas of its own, so a long drawing
  // isn't drawn again for every move of the pen.
  const live = document.createElement("canvas");
  const ruled = o.ink.lines > 0;
  // Handwriting's page, under the ink.
  const page = document.createElement("div");
  page.className = "ink-page";
  root.classList.toggle("ruled", ruled);
  root.append(...(ruled ? [page] : []), canvas, live);

  let now = o.ink.strokes;
  let past: InkStroke[][] = [];
  let future: InkStroke[][] = [];
  let box = { width: 0, height: 0 };
  let view: InkView = START;
  /** All the ink is in the window, and is fitted again when its size changes,
   *  till something is drawn or moved. */
  let fitted = true;

  // ------------------------------------------------------------- drawing it

  /** A canvas ready to draw on in the paper's units, as it is. */
  const contextOf = (c: HTMLCanvasElement) => {
    const g = c.getContext("2d");
    if (!g) return null;
    const ratio = window.devicePixelRatio || 1;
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
  /** Dots on the paper, with a bigger one every fifth, as on dotted paper:
   *  they grow apart and together with the zoom, so how big a thing is being
   *  drawn can be seen. Zoomed far out, the bigger ones alone. They are
   *  stamped from a tile of five by five: thousands painted one by one made
   *  moving the paper stutter. */
  let tile: { k: number; colour: string; of: HTMLCanvasElement } | null = null;
  const dots = (g: CanvasRenderingContext2D, colour: string) => {
    const ratio = window.devicePixelRatio || 1;
    const side = 5 * DOT_GAP;
    if (tile?.k !== view.k || tile.colour !== colour) {
      const of = document.createElement("canvas");
      of.width = of.height = Math.max(1, Math.min(MOST_TILE, Math.round(side * view.k * ratio)));
      const t = of.getContext("2d");
      if (!t) return;
      const px = of.width / side;
      t.fillStyle = colour;
      const every = DOT_GAP * view.k < DOT_LEAST ? 5 : 1;
      // The bigger dot is in the tile's middle, clear of its edges.
      for (let i = 0; i < 5; i += every)
        for (let j = 0; j < 5; j += every) {
          const size = ((i === 0 && j === 0 ? 3.5 : 2) / view.k) * px;
          const at = (n: number) => (((n * DOT_GAP + side / 2) % side) * px - size / 2);
          t.fillRect(at(i), at(j), size, size);
        }
      tile = { k: view.k, colour, of };
    }
    const pattern = g.createPattern(tile.of, "repeat");
    if (!pattern) return;
    const scale = side / tile.of.width;
    pattern.setTransform(new DOMMatrix([scale, 0, 0, scale, -side / 2, -side / 2]));
    g.fillStyle = pattern;
    const from = toPaper(view, { x: 0, y: 0 });
    g.fillRect(from.x, from.y, box.width / view.k, box.height / view.k);
  };
  const lines = () => {
    if (!ruled) return 0;
    const ink = inkBounds(now);
    return ink ? linesFor(ink.y + ink.height) : 1;
  };
  /** The lines on the page: those written on and some to go on with. Only
   *  those written on go in the document. */
  const shown = () => Math.min(MOST_LINES, Math.max(filling(), lines() + SPARE));
  /** How big the page is when it is as wide as the window. */
  const across = () => Math.max(0.05, Math.min(1, (box.width - 2 * ROUND) / (SHEET + 2 * EDGE)));
  /** The lines that fill the window then. */
  const filling = () => Math.min(SHEET_LINES, Math.max(1, Math.floor(((box.height - 2 * ROUND) / across() - TAILS - 2 * EDGE) / LINE)));
  /** Handwriting's page, on the paper. */
  const pageArea = () => ({ x: -EDGE, y: -EDGE, width: SHEET + 2 * EDGE, height: shown() * LINE + TAILS + 2 * EDGE });
  /** The page handwriting goes on, and its lines. With guides, each line
   *  has two fainter ones over it: the top of the capitals, and (dashed)
   *  the top of the small letters. */
  const placePage = () => {
    const a = pageArea();
    Object.assign(page.style, { left: `${view.x + a.x * view.k}px`, top: `${view.y + a.y * view.k}px`, width: `${a.width * view.k}px`, height: `${a.height * view.k}px` });
  };
  /** Dashes to fill the small letters' guide with: a canvas's own dashed
   *  lines, a page of them across the screen, made moving it stutter. */
  let dash: { colour: string; of: HTMLCanvasElement } | null = null;
  const dashes = (g: CanvasRenderingContext2D, colour: string) => {
    if (dash?.colour !== colour) {
      const of = document.createElement("canvas");
      of.width = 8;
      of.height = 1;
      const t = of.getContext("2d");
      if (!t) return null;
      t.fillStyle = colour;
      t.fillRect(0, 0, 3, 1);
      dash = { colour, of };
    }
    const pattern = g.createPattern(dash.of, "repeat");
    pattern?.setTransform(new DOMMatrix([1 / view.k, 0, 0, 1 / view.k, 0, 0]));
    return pattern;
  };
  const rules = (g: CanvasRenderingContext2D, colour: string) => {
    // Only what is in the window.
    const from = toPaper(view, { x: 0, y: 0 });
    const to = toPaper(view, { x: box.width, y: box.height });
    const left = Math.max(0, from.x);
    const wide = Math.min(SHEET, to.x) - left;
    if (wide <= 0) return;
    const first = Math.max(1, Math.floor(from.y / LINE));
    const last = Math.min(shown(), Math.ceil(to.y / LINE) + 1);
    const rows = (above: number, opacity: number, fill: string | CanvasPattern) => {
      g.globalAlpha = opacity;
      g.fillStyle = fill;
      for (let i = first; i <= last; i++) g.fillRect(left, i * LINE - above, wide, 1 / view.k);
    };
    const guided = o.guides?.() ?? false;
    rows(0, guided ? 0.6 : 0.45, colour);
    if (guided) {
      rows(CAPITALS, 0.22, colour);
      const dashed = dashes(g, colour);
      if (dashed) rows(SMALL, 0.3, dashed);
    } else {
      // The first line has one over it, to write between.
      g.fillRect(left, 0, wide, 1 / view.k);
    }
    g.globalAlpha = 1;
  };
  /** Everything off a canvas. */
  const wipe = (g: CanvasRenderingContext2D) => {
    const from = toPaper(view, { x: 0, y: 0 });
    g.clearRect(from.x, from.y, box.width / view.k + 1, box.height / view.k + 1);
  };
  const drawAll = () => {
    if (ruled) placePage();
    const g = contextOf(canvas);
    if (!g) return;
    wipe(g);
    const css = getComputedStyle(root);
    if (ruled) rules(g, css.getPropertyValue("--muted").trim() || "#5f6368");
    else {
      g.globalAlpha = 0.3;
      dots(g, css.getPropertyValue("--muted").trim() || "#5f6368");
      g.globalAlpha = 1;
    }
    for (const s of inOrder(now)) ink(g, s);
  };
  let asked = 0;
  /** The one stroke that changed since the last drawing, when that is all. */
  let added: InkStroke | null = null;
  const redraw = () => {
    added = null;
    asked ||= requestAnimationFrame(() => {
      asked = 0;
      const g = added && contextOf(canvas);
      if (g && added) ink(g, added);
      else drawAll();
      added = null;
      drawLive();
    });
  };
  const look = (to: InkView, fits = false) => {
    // Handwriting's page at the window's width is its 100%.
    if (to.k !== view.k) o.onZoom?.(Math.round((to.k / (ruled ? across() : 1)) * 100));
    view = ruled ? keptIn(to, box, pageArea()) : to;
    fitted = fits;
    redraw();
  };
  const whole = () => {
    const ink = inkBounds(now);
    if (ruled) {
      // The page across the window, from its top, or from the last lines
      // written on when there are too many to see (look() keeps it in sight).
      const k = across();
      return { k, x: 0, y: Math.min(ROUND + EDGE * k, box.height - (lines() + 1.4) * LINE * k) };
    }
    return ink ? fit(box, ink) : START;
  };
  const fitAgain = () => look(whole(), true);

  const resize = () => {
    const r = root.getBoundingClientRect();
    if (r.width === box.width && r.height === box.height) return;
    box = { width: r.width, height: r.height };
    const ratio = window.devicePixelRatio || 1;
    for (const c of [canvas, live]) {
      c.width = Math.round(r.width * ratio);
      c.height = Math.round(r.height * ratio);
    }
    look(fitted ? whole() : view, fitted);
    // Now, not next frame: a canvas given a new size is empty until drawn.
    drawAll();
    drawLive();
  };
  const watch = typeof ResizeObserver === "function" ? new ResizeObserver(resize) : null;

  // --------------------------------------------------------------- changing it

  const change = (to: InkStroke[]) => {
    fitted = false;
    past.push(now);
    future = [];
    now = to;
    look(view, fitted);
    o.onChange();
  };
  const step = (from: InkStroke[][], onto: InkStroke[][]) => {
    const to = from.pop();
    if (!to) return;
    onto.push(now);
    now = to;
    look(view, fitted);
    o.onChange();
  };

  // ---------------------------------------------------------------- pointers

  /** What is going on: a stroke, a rubbing out, or the paper being moved. */
  type Doing =
    | { kind: "draw"; id: number; touch: boolean; stroke: InkStroke }
    | { kind: "erase"; id: number; touch: boolean; before: InkStroke[] }
    | { kind: "move"; id: number; at: Spot };
  let doing: Doing | null = null;
  /** The touches on the screen: where each is, where and when it came down,
   *  the furthest it has been from there, where it was when the last one came
   *  down, and whether it has moved the paper (one that has goes on doing so
   *  with the next, and never draws), or is a hand: something was drawn
   *  while it was down. */
  const fingers = new Map<number, { at: Spot; from: Spot; mark: Spot; since: number; far: number; moves: boolean; hand: boolean }>();
  /** When the last touch came down. */
  let landed = 0;
  /** The two moving the paper. */
  let two: [number, number] | null = null;
  /** They came down apart (`along`), so one could be a hand after all. */
  let unsure = false;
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
    // Handwriting stays on its sheet, which only goes on downwards.
    const point: InkPoint = ruled ? { x: Math.min(SHEET, Math.max(0, p.x)), y: Math.max(0, p.y) } : { x: p.x, y: p.y };
    if (e.pointerType === "pen") point.p = Math.round(e.pressure * 100);
    return point;
  };
  /** Where the live canvas has ink, so only that is wiped (null: nowhere). */
  let wet: ReturnType<typeof inkBounds> = null;
  let wetView = view;
  const drawLive = () => {
    const stroke = doing?.kind === "draw" ? doing.stroke : null;
    if (!stroke && !wet) return;
    const g = contextOf(live);
    if (!g) return;
    if (wet && wetView !== view) wipe(g);
    else if (wet) g.clearRect(wet.x - 2 / view.k, wet.y - 2 / view.k, wet.width + 4 / view.k, wet.height + 4 / view.k);
    wet = stroke ? inkBounds([stroke]) : null;
    wetView = view;
    if (stroke) ink(g, stroke);
  };
  /** The live stroke next frame, however many moves a frame brings. */
  let liveAsked = 0;
  const redrawLive = () => {
    liveAsked ||= requestAnimationFrame(() => {
      liveAsked = 0;
      drawLive();
    });
  };
  const erase = (e: PointerEvent) => {
    const at = toPaper(view, spot(e));
    const left = now.filter((s) => !touches(s, at, RUBBER / view.k));
    if (left.length === now.length) return;
    now = left;
    redraw();
  };
  /** Stop, leaving no trace: a second finger came down, or the system took over. */
  const abandon = () => {
    if (doing?.kind === "erase") now = doing.before;
    doing = null;
    redraw();
  };
  const pair = (): [Spot, Spot] | null => {
    const [a, b] = two ? [fingers.get(two[0]), fingers.get(two[1])] : [];
    return a && b ? [a.at, b.at] : null;
  };

  /** The finger going along with this one, if one is: then the two were put
   *  down to move the paper. One of them may have begun to draw; with a pen
   *  about, neither has. */
  const along = (id: number, time: number): number | null => {
    if (two || time - landed > ALONG_TIME || (doing && (doing.kind === "move" || !doing.touch))) return null;
    const gone = (f: { at: Spot; mark: Spot } | undefined) => (f ? Math.hypot(f.at.x - f.mark.x, f.at.y - f.mark.y) : 0);
    if (fingers.get(id)?.hand) return null;
    const mine = gone(fingers.get(id));
    for (const [other, f] of fingers) {
      if (other === id || f.hand || (doing && doing.id !== id && doing.id !== other)) continue;
      const its = gone(f);
      if (Math.min(mine, its) >= ALONG && Math.max(mine, its) <= 2 * Math.min(mine, its)) return other;
    }
    return null;
  };

  const down = (e: PointerEvent) => {
    const touch = e.pointerType === "touch";
    if (e.pointerType === "pen") penSeen();
    e.preventDefault();
    root.focus({ preventScroll: true });
    if (echo(e)) return;
    if (touch) {
      const at = spot(e);
      const other = [...fingers].reverse().find(([id, f]) => id !== e.pointerId && (f.moves || (e.timeStamp - f.since < TOGETHER && f.far < SETTLED)));
      const finger = { at, from: at, mark: at, since: e.timeStamp, far: 0, moves: false, hand: false };
      landed = e.timeStamp;
      for (const f of fingers.values()) f.mark = f.at;
      fingers.set(e.pointerId, finger);
      // A third finger, or a hand while a pen or a mouse is drawing.
      if (two || (doing && !(doing.kind !== "move" && doing.touch))) return;
      if (other) {
        if (doing) abandon();
        two = [other[0], e.pointerId];
        unsure = false;
        finger.moves = other[1].moves = true;
        return;
      }
      if (penPresent()) return;
      // The hand rested first, and this is the finger that writes; or this
      // is the hand, coming down while a finger writes.
      if (doing && (fingers.get(doing.id)?.far ?? 0) < RESTING) abandon();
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
    const finger = fingers.get(e.pointerId);
    if (finger) {
      const was = pair();
      finger.at = spot(e);
      finger.far = Math.max(finger.far, Math.hypot(finger.at.x - finger.from.x, finger.at.y - finger.from.y));
      const is = pair();
      if (was && is && two?.includes(e.pointerId)) return look(pinched(view, was, is));
      const other = along(e.pointerId, e.timeStamp);
      if (other !== null) {
        two = [other, e.pointerId];
        unsure = true;
        for (const id of two) fingers.get(id)!.moves = true;
        return abandon();
      }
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
    if (doing.kind === "draw") redrawLive();
  };

  const up = (e: PointerEvent) => {
    if (e.pointerType === "touch") lifted = { at: spot(e), time: e.timeStamp };
    fingers.delete(e.pointerId);
    if (two?.includes(e.pointerId)) {
      // If it was a hand that slid, one stroke is lost, and not each one
      // until it lifts.
      if (unsure) for (const f of fingers.values()) f.moves = false;
      two = null;
    }
    if (!doing || doing.id !== e.pointerId) return;
    const was = doing;
    doing = null;
    root.classList.remove("moving");
    if (e.type === "pointercancel") {
      doing = was;
      return abandon();
    }
    if (was.kind !== "move" && was.touch) for (const f of fingers.values()) f.hand = true;
    if (was.kind === "draw") {
      const stroke = { ...was.stroke, points: simplify(was.stroke.points) };
      const lined = lines();
      const waiting = asked;
      change([...now, stroke]);
      // Only the new stroke is drawn, on top of the rest, unless it goes
      // under some of them or the paper has changed.
      if (stroke.tool === "pen" && lines() === lined && !waiting) added = stroke;
      // The next empty line is brought into the window.
      const under = (lines() + 1.4) * LINE * view.k + view.y - box.height;
      if (lines() > lined && under > 0) look(moved(view, 0, -under));
    }
    else if (was.kind === "erase" && now !== was.before) {
      const after = now;
      now = was.before;
      change(after);
    }
  };

  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? box.height : 1;
    if (e.ctrlKey || e.metaKey) return look(zoomed(view, spot(e), Math.exp((-e.deltaY * unit) / 300)));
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
    strokes: () => now,
    undo: () => step(past, future),
    redo: () => step(future, past),
    clear: () => now.length && change([]),
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    zoom: (by) => look(zoomed(view, { x: box.width / 2, y: box.height / 2 }, by)),
    fit: fitAgain,
    lines,
    redraw,
    destroy: () => {
      watch?.disconnect();
      if (asked) cancelAnimationFrame(asked);
      if (liveAsked) cancelAnimationFrame(liveAsked);
      past = future = [];
    },
  };
}
