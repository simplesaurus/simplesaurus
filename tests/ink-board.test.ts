// @vitest-environment jsdom
// What draws and what moves the paper (src/diagrams/ink-board.ts, ink-view.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import { forgetPen, inkBoard, penPresent, type BoardTool, type InkBoard } from "../src/diagrams/ink-board";
import { emptyInk } from "../src/diagrams/ink";
import { fit, keptIn, pinched, START, toPaper, zoomed } from "../src/diagrams/ink-view";
import { RUNS } from "./gen/runs";

const box = { width: 824, height: 324 };

let board: InkBoard;
let tool: BoardTool;
let changes = 0;
beforeEach(() => {
  forgetPen();
  changes = 0;
  tool = { tool: "pen", colour: "black", width: 5 };
  // jsdom lays nothing out: the paper is given its size here.
  globalThis.ResizeObserver = class {
    constructor(private run: () => void) {}
    observe(el: Element) {
      el.getBoundingClientRect = () => ({ left: 0, top: 0, right: box.width, bottom: box.height, x: 0, y: 0, ...box, toJSON: () => ({}) });
      this.run();
    }
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
  HTMLCanvasElement.prototype.getContext = (() => null) as never;
  open();
});
const open = () => {
  board = inkBoard({ ink: emptyInk(), tool: () => tool, colour: () => "#000", onChange: () => changes++ });
  document.body.append(board.el);
};
const close = () => {
  board.destroy();
  board.el.remove();
};
afterEach(close);
/** New paper, for each case of a law: what was drawn in the thousands
 *  before it, and its undoing, would fill the memory. */
const fresh = () => (close(), open());

type Extra = { id?: number; at?: number; ctrlKey?: boolean; button?: number; buttons?: number; pressure?: number; isPrimary?: boolean };
function send(type: string, pointerType: string, x: number, y: number, o: Extra = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: o.button ?? 0, buttons: o.buttons ?? 1, ctrlKey: o.ctrlKey ?? false });
  Object.defineProperties(e, { pointerType: { value: pointerType }, pointerId: { value: o.id ?? 1 }, pressure: { value: o.pressure ?? 0.5 }, ...(o.isPrimary === undefined ? {} : { isPrimary: { value: o.isPrimary } }), ...(o.at === undefined ? {} : { timeStamp: { value: o.at } }) });
  board.el.dispatchEvent(e);
}
const drag = (kind: string, from: [number, number], to: [number, number], o: Extra = {}) => {
  send("pointerdown", kind, ...from, o);
  send("pointermove", kind, ...to, o);
  send("pointerup", kind, ...to, o);
};
/** Where the paper's own corner is on screen, from where a dot lands. */
const dotAt = (x: number, y: number) => {
  send("pointerdown", "mouse", x, y);
  send("pointerup", "mouse", x, y);
  const p = board.strokes().at(-1)?.points[0];
  board.undo();
  return p;
};

describe("drawing on the paper", () => {
  it("a mouse draws, and undo and redo take it off and put it back", () => {
    drag("mouse", [100, 100], [200, 100]);
    expect(board.strokes()).toHaveLength(1);
    expect(board.strokes()[0]?.points).toEqual([{ x: 100, y: 100 }, { x: 200, y: 100 }]);
    board.undo();
    expect(board.strokes()).toHaveLength(0);
    board.redo();
    expect([board.strokes().length, changes]).toEqual([1, 3]);
  });

  it("with no pen, one finger draws", () => {
    drag("touch", [100, 100], [200, 100]);
    expect(board.strokes()).toHaveLength(1);
  });

  it("two fingers move the paper and draw nothing, even with the first already down, nor does the one lifted last", () => {
    const was = dotAt(400, 150);
    send("pointerdown", "touch", 100, 100, { id: 1 });
    send("pointermove", "touch", 110, 100, { id: 1 });
    send("pointerdown", "touch", 300, 100, { id: 2 });
    send("pointermove", "touch", 160, 140, { id: 1 });
    send("pointermove", "touch", 350, 140, { id: 2 });
    send("pointerup", "touch", 160, 140, { id: 1 });
    send("pointermove", "touch", 500, 200, { id: 2 });
    send("pointerup", "touch", 500, 200, { id: 2 });
    expect(board.strokes()).toHaveLength(0);
    expect(dotAt(400, 150)).not.toEqual(was);
    // And then a finger draws again.
    drag("touch", [100, 100], [200, 100]);
    expect(board.strokes()).toHaveLength(1);
  });

  it("once there is a pen only it draws: a finger does nothing, and two still move the paper", () => {
    send("pointermove", "pen", 50, 50, { buttons: 0 });
    expect(penPresent()).toBe(true);
    drag("touch", [100, 100], [200, 100]);
    expect(board.strokes()).toHaveLength(0);
    drag("pen", [100, 100], [200, 100], { pressure: 0.8 });
    expect(board.strokes()[0]?.points[0]).toEqual({ x: 100, y: 100, p: 80 });
    const was = dotAt(400, 150);
    send("pointerdown", "touch", 100, 100, { id: 1 });
    send("pointerdown", "touch", 300, 100, { id: 2 });
    send("pointermove", "touch", 200, 160, { id: 1 });
    expect(dotAt(400, 150)).not.toEqual(was);
  });

  it("a palm that lands while the pen draws changes nothing", () => {
    send("pointerdown", "pen", 100, 100, { id: 9 });
    send("pointerdown", "touch", 300, 250, { id: 1 });
    send("pointerdown", "touch", 340, 260, { id: 2 });
    send("pointermove", "touch", 360, 290, { id: 2 });
    send("pointermove", "pen", 200, 100, { id: 9 });
    send("pointerup", "pen", 200, 100, { id: 9 });
    expect(board.strokes().map((s) => s.points.map(({ x, y }) => [x, y]))).toEqual([[[100, 100], [200, 100]]]);
  });

  it("a palm that lands before the pen's first stroke gives way to it", () => {
    send("pointerdown", "touch", 300, 250, { id: 1 });
    drag("pen", [100, 100], [200, 100], { id: 9 });
    send("pointerup", "touch", 300, 250, { id: 1 });
    expect(board.strokes()).toHaveLength(1);
  });

  it("Ctrl, Space or the middle button held moves the paper with a mouse", () => {
    const was = dotAt(400, 150);
    drag("mouse", [100, 100], [150, 100], { ctrlKey: true });
    expect(dotAt(400, 150)?.x).toBe(was!.x - 50);
    drag("mouse", [100, 100], [150, 100], { button: 1, buttons: 4 });
    expect(dotAt(400, 150)?.x).toBe(was!.x - 100);
    board.el.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    drag("mouse", [150, 100], [50, 100]);
    board.el.dispatchEvent(new KeyboardEvent("keyup", { key: " " }));
    expect(dotAt(400, 150)).toEqual(was);
    expect(board.strokes()).toHaveLength(0);
  });

  it("the wheel moves the paper, and with Ctrl zooms about the pointer", () => {
    const was = dotAt(400, 150)!;
    board.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, clientX: 400, clientY: 150 }));
    expect(dotAt(400, 150)).toEqual({ x: was.x, y: was.y + 30 });
    const at = dotAt(300, 100)!;
    board.el.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, ctrlKey: true, clientX: 300, clientY: 100 }));
    const after = dotAt(300, 100)!;
    expect(Math.hypot(after.x - at.x, after.y - at.y)).toBeLessThan(0.01);
    expect(Math.abs(dotAt(400, 100)!.x - after.x)).toBeLessThan(99);
  });

  it("the eraser, or a pen's own rubber end, takes off the strokes it touches in one step", () => {
    drag("mouse", [100, 100], [200, 100]);
    drag("mouse", [100, 200], [200, 200]);
    tool = { ...tool, tool: "eraser" };
    drag("mouse", [150, 60], [150, 100]);
    expect(board.strokes()).toHaveLength(1);
    board.undo();
    expect(board.strokes()).toHaveLength(2);
    tool = { ...tool, tool: "pen" };
    drag("pen", [150, 200], [150, 200], { button: 5, buttons: 32 });
    expect(board.strokes()).toHaveLength(1);
  });

  it("the mouse press WebKitGTK adds after a tap draws nothing more, but a real one elsewhere does", () => {
    drag("touch", [100, 100], [100, 100]);
    drag("mouse", [102, 101], [102, 101]);
    expect(board.strokes()).toHaveLength(1);
    drag("mouse", [300, 101], [320, 101]);
    expect(board.strokes()).toHaveLength(2);
  });

  it("ruled lines follow the writing, and the sheet has a fixed width", () => {
    board.destroy();
    board = inkBoard({ ink: { ...emptyInk(), lines: 1 }, tool: () => tool, colour: () => "#000", onChange: () => changes++ });
    document.body.append(board.el);
    drag("mouse", [100, 45], [200, 55]);
    expect(board.lines()).toBe(1);
    drag("mouse", [100, 70], [5000, 80]);
    expect(board.lines()).toBe(2);
    expect(Math.max(...board.strokes().flatMap((s) => s.points.map((p) => p.x)))).toBe(5400);
    board.undo();
    expect(board.lines()).toBe(1);
  });

  describe("two fingers, however they come down", () => {
    const line = (id: number, from: number, at: number) => {
      send("pointerdown", "touch", from, 100, { id, at });
      for (let i = 1; i <= 6; i++) send("pointermove", "touch", from + i * 10, 100, { id, at: at + i * 10 });
      send("pointerup", "touch", from + 60, 100, { id, at: at + 70 });
    };

    it("move the paper whenever the second lands, and whichever of them moves", () => {
      fc.assert(
        fc.property(fc.integer({ min: 0, max: 1900 }), fc.integer({ min: 0, max: 120 }), fc.integer({ min: 0, max: 120 }), (gap, one, other) => {
          fc.pre(one + other > 0);
          fresh();
          const was = dotAt(400, 150);
          const before = board.strokes().length;
          send("pointerdown", "touch", 100, 100, { id: 1, at: 10000 });
          send("pointerdown", "touch", 300, 100, { id: 2, at: 10000 + gap });
          send("pointermove", "touch", 100, 100 + one, { id: 1, at: 10010 + gap });
          send("pointermove", "touch", 300, 100 + other, { id: 2, at: 10020 + gap });
          send("pointerup", "touch", 100, 100 + one, { id: 1, at: 10030 + gap });
          send("pointerup", "touch", 300, 100 + other, { id: 2, at: 10040 + gap });
          expect(board.strokes()).toHaveLength(before);
          expect(dotAt(400, 150)).not.toEqual(was);
        }),
        { numRuns: RUNS },
      );
    });

    it("drop the mark the first made coming down, and keep a line it had drawn", () => {
      for (const [far, kept] of [[20, 0], [80, 1]] as const) {
        send("pointerdown", "touch", 100, 100, { id: 1, at: 1000 });
        send("pointermove", "touch", 100 + far, 100, { id: 1, at: 1300 });
        send("pointerdown", "touch", 300, 100, { id: 2, at: 1400 });
        send("pointermove", "touch", 300, 200, { id: 2, at: 1450 });
        send("pointerup", "touch", 300, 200, { id: 2, at: 1500 });
        send("pointerup", "touch", 100 + far, 100, { id: 1, at: 1510 });
        expect(board.strokes()).toHaveLength(kept);
      }
    });

    it("go on with it when one is lifted and put back", () => {
      send("pointerdown", "touch", 100, 100, { id: 1, at: 1000 });
      send("pointerdown", "touch", 200, 100, { id: 2, at: 1150 });
      for (const id of [1, 2]) send("pointermove", "touch", id * 100, 150, { id, at: 1200 });
      send("pointerup", "touch", 200, 150, { id: 2, at: 1300 });
      send("pointerdown", "touch", 200, 150, { id: 3, at: 2500 });
      send("pointermove", "touch", 100, 170, { id: 1, at: 2550 });
      send("pointermove", "touch", 200, 170, { id: 3, at: 2560 });
      send("pointerup", "touch", 100, 170, { id: 1, at: 2600 });
      send("pointerup", "touch", 200, 170, { id: 3, at: 2610 });
      expect(board.strokes()).toHaveLength(0);
      expect(dotAt(500, 100)?.y).toBeCloseTo(30, 0);
    });

    it("move it with the first held still so long that it was taken for gone", () => {
      send("pointerdown", "touch", 100, 100, { id: 1, at: 1000 });
      send("pointerdown", "touch", 300, 100, { id: 2, at: 6000 });
      send("pointermove", "touch", 100, 101, { id: 1, at: 6050 });
      send("pointermove", "touch", 300, 200, { id: 2, at: 6100 });
      send("pointerup", "touch", 300, 200, { id: 2, at: 6200 });
      send("pointerup", "touch", 100, 101, { id: 1, at: 6210 });
      expect(board.strokes()).toHaveLength(0);
      expect(dotAt(500, 100)).not.toEqual({ x: 500, y: 100 });
    });

    // A busy computer, or the touchscreen's driver, can lose any of them.
    it("after any touches whose lifting was never heard of, a finger draws and two move the paper", () => {
      const touch = fc.record({ id: fc.integer({ min: 1, max: 4 }), x: fc.integer({ min: 0, max: 800 }), to: fc.integer({ min: 0, max: 800 }), wait: fc.integer({ min: 0, max: 900 }), lifts: fc.boolean() });
      fc.assert(
        fc.property(fc.array(touch, { maxLength: 6 }), (touches) => {
          fresh();
          let at = 10000;
          for (const t of touches) {
            at += t.wait;
            send("pointerdown", "touch", t.x, 100, { id: t.id, at });
            send("pointermove", "touch", t.to, 140, { id: t.id, at: (at += 20) });
            if (t.lifts) send("pointerup", "touch", t.to, 140, { id: t.id, at: (at += 20) });
          }
          at += 2500;
          // (What the last of them was drawing is kept as this one lands.)
          send("pointerdown", "touch", 200, 100, { id: 11, at });
          const before = board.strokes().length;
          send("pointermove", "touch", 260, 100, { id: 11, at: at + 20 });
          send("pointerup", "touch", 260, 100, { id: 11, at: at + 40 });
          expect(board.strokes()).toHaveLength(before + 1);
          const was = dotAt(400, 150);
          send("pointerdown", "touch", 100, 100, { id: 12, at: at + 1000 });
          send("pointerdown", "touch", 300, 100, { id: 13, at: at + 1020 });
          send("pointermove", "touch", 300, 180, { id: 13, at: at + 1040 });
          send("pointerup", "touch", 300, 180, { id: 13, at: at + 1060 });
          send("pointerup", "touch", 100, 100, { id: 12, at: at + 1070 });
          expect(board.strokes()).toHaveLength(before + 1);
          expect(dotAt(400, 150)).not.toEqual(was);
        }),
        { numRuns: RUNS },
      );
    });

    it("are told from one alone at once, where the page says which touch is the first", () => {
      const first = (id: number, x: number, at: number, isPrimary: boolean) => send("pointerdown", "touch", x, 100, { id, at, isPrimary });
      first(1, 100, 1000, true);
      first(2, 300, 1020, false);
      // Neither was heard to lift, and half a second later one finger draws.
      first(3, 200, 1520, true);
      send("pointermove", "touch", 260, 100, { id: 3, at: 1540 });
      send("pointerup", "touch", 260, 100, { id: 3, at: 1560 });
      line(4, 300, 1700);
      expect(board.strokes()).toHaveLength(2);
    });

    it("a line whose lifting was missed is kept when the next begins", () => {
      send("pointerdown", "touch", 100, 100, { id: 1, at: 1000 });
      send("pointermove", "touch", 200, 100, { id: 1, at: 1100 });
      line(2, 300, 4000);
      expect(board.strokes().map((s) => s.points[0]?.x)).toEqual([100, 300]);
    });
  });

  it("handwriting's page stays in sight, and any line of it can be brought to the middle", () => {
    const n = fc.integer({ min: -20000, max: 20000 });
    fc.assert(
      fc.property(n, n, fc.integer({ min: 5, max: 600 }), fc.integer({ min: 200, max: 9000 }), fc.double({ min: 0, max: 1, noNaN: true }), (x, y, percent, height, share) => {
        const page = { x: -170, y: -170, width: 5740, height };
        const k = percent / 100;
        const v = keptIn({ x, y, k }, box, page);
        const inside = (at: number, from: number, length: number, size: number) => Math.min(size, at + (from + length) * k) - Math.max(0, at + from * k);
        expect(inside(v.x, page.x, page.width, box.width)).toBeGreaterThan(0);
        expect(inside(v.y, page.y, page.height, box.height)).toBeGreaterThan(0);
        expect(keptIn(v, box, page)).toEqual(v);
        // Moved so this place on the page is in the middle, it stays there.
        const middle = box.height / 2 - (page.y + share * height) * k;
        expect(keptIn({ x, y: middle, k }, box, page).y).toBeCloseTo(middle, 6);
      }),
      { numRuns: RUNS },
    );
  });

  it("two fingers bring handwriting's first line down to the middle, and it stays there to write on", () => {
    board.destroy();
    board = inkBoard({ ink: { ...emptyInk(), lines: 1 }, tool: () => tool, colour: () => "#000", onChange: () => changes++ });
    document.body.append(board.el);
    const before = dotAt(300, 50)!;
    send("pointerdown", "touch", 200, 60, { id: 1 });
    send("pointerdown", "touch", 400, 60, { id: 2 });
    for (let y = 60; y <= 180; y += 20) for (const id of [1, 2]) send("pointermove", "touch", id * 200, y, { id });
    for (const id of [1, 2]) send("pointerup", "touch", id * 200, 180, { id });
    drag("mouse", [300, 170], [340, 170]);
    const p = board.strokes()[0]!.points[0]!;
    expect(p.y).toBeCloseTo(before.y, 0);
    drag("mouse", [350, 170], [380, 170]);
    expect(board.strokes()[1]!.points[0]!.y).toBeCloseTo(p.y, 0);
  });

  it("the paper has no edges: moved along, drawing goes on past where it started", () => {
    drag("mouse", [100, 100], [500, 100], { ctrlKey: true });
    drag("mouse", [100, 100], [200, 100]);
    expect(board.strokes()[0]?.points[0]).toEqual({ x: -300, y: 100 });
  });

  it("a stroke the system takes over leaves nothing", () => {
    send("pointerdown", "touch", 100, 100);
    send("pointercancel", "touch", 120, 100);
    expect([board.strokes().length, changes]).toEqual([0, 0]);
  });
});

describe("where the paper is", () => {
  const spot = fc.record({ x: fc.integer({ min: 0, max: 824 }), y: fc.integer({ min: 0, max: 324 }) });

  it("zooming keeps what is under the pointer under it", () => {
    fc.assert(
      fc.property(spot, fc.double({ min: 0.001, max: 50, noNaN: true }), (at, by) => {
        const [a, b] = [toPaper(START, at), toPaper(zoomed(START, at, by), at)];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);
      }),
      { numRuns: RUNS },
    );
  });

  it("two fingers moved together move it as far", () => {
    expect(pinched(START, [{ x: 10, y: 10 }, { x: 110, y: 10 }], [{ x: 40, y: 30 }, { x: 140, y: 30 }])).toEqual({ x: 30, y: 20, k: 1 });
  });

  it("Fit brings all the ink into the window, wherever it was drawn, and no bigger than it was", () => {
    const at = fc.integer({ min: -4000, max: 4000 });
    const long = fc.integer({ min: 1, max: 4000 });
    fc.assert(
      fc.property(fc.record({ x: at, y: at, width: long, height: long }), (ink) => {
        const v = fit(box, ink);
        expect(v.k).toBeLessThanOrEqual(1);
        expect(ink.x * v.k + v.x).toBeGreaterThanOrEqual(0);
        expect(ink.y * v.k + v.y).toBeGreaterThanOrEqual(0);
        expect((ink.x + ink.width) * v.k + v.x).toBeLessThanOrEqual(box.width);
        expect((ink.y + ink.height) * v.k + v.y).toBeLessThanOrEqual(box.height);
      }),
      { numRuns: RUNS },
    );
  });
});
