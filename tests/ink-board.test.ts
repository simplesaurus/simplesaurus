// @vitest-environment jsdom
// What draws and what moves the paper (src/diagrams/ink-board.ts, ink-view.ts).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fc from "fast-check";
import { forgetPen, inkBoard, penPresent, type BoardTool, type InkBoard } from "../src/diagrams/ink-board";
import { emptyInk } from "../src/diagrams/ink";
import { fit, held, pinched, toPaper, zoomed } from "../src/diagrams/ink-view";
import { RUNS } from "./gen/runs";

const box = { width: 824, height: 324 };
const paper = { width: 1600, height: 600 };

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
  board = inkBoard({ ink: emptyInk(), tool: () => tool, colour: () => "#000", onChange: () => changes++ });
  document.body.append(board.el);
});
afterEach(() => {
  board.destroy();
  board.el.remove();
});

type Extra = { id?: number; ctrlKey?: boolean; button?: number; buttons?: number; pressure?: number };
function send(type: string, pointerType: string, x: number, y: number, o: Extra = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button: o.button ?? 0, buttons: o.buttons ?? 1, ctrlKey: o.ctrlKey ?? false });
  Object.defineProperties(e, { pointerType: { value: pointerType }, pointerId: { value: o.id ?? 1 }, pressure: { value: o.pressure ?? 0.5 } });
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
    expect(board.strokes()[0]?.points).toEqual([{ x: 176, y: 176 }, { x: 376, y: 176 }]);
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
    expect(board.strokes()[0]?.points[0]).toEqual({ x: 176, y: 176, p: 80 });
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
    expect(board.strokes().map((s) => s.points.map(({ x, y }) => [x, y]))).toEqual([[[176, 176], [376, 176]]]);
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
    expect(dotAt(400, 150)?.x).toBe(was!.x - 100);
    drag("mouse", [100, 100], [150, 100], { button: 1, buttons: 4 });
    expect(dotAt(400, 150)?.x).toBe(was!.x - 200);
    board.el.dispatchEvent(new KeyboardEvent("keydown", { key: " " }));
    drag("mouse", [150, 100], [50, 100]);
    board.el.dispatchEvent(new KeyboardEvent("keyup", { key: " " }));
    expect(dotAt(400, 150)).toEqual(was);
    expect(board.strokes()).toHaveLength(0);
  });

  it("the wheel moves the paper, and with Ctrl zooms about the pointer", () => {
    const was = dotAt(400, 150)!;
    board.el.dispatchEvent(new WheelEvent("wheel", { deltaY: 30, clientX: 400, clientY: 150 }));
    expect(dotAt(400, 150)).toEqual({ x: was.x, y: was.y + 60 });
    const at = dotAt(300, 100)!;
    board.el.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, ctrlKey: true, clientX: 300, clientY: 100 }));
    const after = dotAt(300, 100)!;
    expect(Math.hypot(after.x - at.x, after.y - at.y)).toBeLessThan(0.01);
    expect(Math.abs(dotAt(400, 100)!.x - after.x)).toBeLessThan(199);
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
      fc.property(spot, fc.double({ min: 0.2, max: 5, noNaN: true }), (at, by) => {
        const view = fit(box, paper);
        const [a, b] = [toPaper(view, at), toPaper(zoomed(view, at, by, box, paper), at)];
        expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeLessThan(1e-6);
      }),
      { numRuns: RUNS },
    );
  });

  it("two fingers moved together move it as far, and it can't be lost", () => {
    const view = fit(box, paper);
    const to = pinched(view, [{ x: 10, y: 10 }, { x: 110, y: 10 }], [{ x: 40, y: 30 }, { x: 140, y: 30 }], box, paper);
    expect([to.x - view.x, to.y - view.y, to.k]).toEqual([30, 20, view.k]);
    fc.assert(
      fc.property(fc.integer({ min: -1e5, max: 1e5 }), fc.integer({ min: -1e5, max: 1e5 }), fc.double({ min: 0.001, max: 100, noNaN: true }), (x, y, k) => {
        const v = held({ x, y, k }, box, paper);
        expect(v.x < box.width && v.y < box.height && v.x + paper.width * v.k > 0 && v.y + paper.height * v.k > 0).toBe(true);
      }),
      { numRuns: RUNS },
    );
  });
});
