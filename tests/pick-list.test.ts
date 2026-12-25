// @vitest-environment jsdom
// A list to pick from, of any length (src/pick-list.ts).
import { expect, it, vi } from "vitest";
import { LINE, pickList, ROW } from "../src/pick-list";

const numbers = (n: number) => Array.from({ length: n }, (_, i) => i);
function make(n: number) {
  const pick = vi.fn();
  const row = vi.fn((i: number) => Object.assign(document.createElement("div"), { textContent: `row ${i}` }));
  const list = pickList<number>({ label: "Numbers", key: String, row, pick });
  document.body.replaceChildren(list.el);
  list.set(numbers(n));
  const press = (key: string) => list.el.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
  const current = () => document.getElementById(list.el.getAttribute("aria-activedescendant") ?? "")?.textContent;
  return { list, pick, row, press, current };
}

it("makes only the rows near the view, and says how many there are", () => {
  const { list, row } = make(10_000);
  expect(row.mock.calls.length).toBeLessThan(60);
  expect(list.el.querySelector('[role="option"]')!.getAttribute("aria-setsize")).toBe("10000");
  expect(list.el.querySelector<HTMLElement>(".pick-rows")!.style.height).toBe(`${10_000 * ROW}px`);
});

it("moves by the keyboard to any row, which is always on the page, and picks it", () => {
  const { pick, press, current } = make(10_000);
  expect(current()).toBe("row 0");
  press("ArrowDown");
  expect(current()).toBe("row 1");
  press("End");
  expect(current()).toBe("row 9999");
  press("Enter");
  expect(pick).toHaveBeenLastCalledWith(9999);
  press("Home");
  press("ArrowUp");
  expect(current()).toBe("row 0");
});

it("keeps the keyboard's row when the items change around it, and shows the one chosen", () => {
  const { list, press, current } = make(100);
  press("ArrowDown");
  press("ArrowDown");
  list.set([-1, ...numbers(100)]);
  expect(current()).toBe("row 2");
  list.choose("90", true);
  expect(list.rowOf("90")!.getAttribute("aria-selected")).toBe("true");
  list.set([]);
  expect(current()).toBeUndefined();
  press("Enter");
});

it("gives a row of two lines its room, and puts the rows after it below", () => {
  const list = pickList<number>({ label: "Numbers", key: String, row: () => document.createElement("div"), lines: (i) => (i % 2 ? 2 : 1), pick: vi.fn() });
  document.body.replaceChildren(list.el);
  list.set(numbers(10_000));
  const at = (i: number) => ((r) => [r.style.top, r.style.height])(list.rowOf(String(i))!);
  expect([at(0), at(1), at(2)]).toEqual([["0px", `${ROW}px`], [`${ROW}px`, `${ROW + LINE}px`], [`${2 * ROW + LINE}px`, `${ROW}px`]]);
  // Far down, what is on the page is still what is in view.
  list.choose("9001", true);
  expect(at(9001)).toEqual([`${9001 * ROW + 4500 * LINE}px`, `${ROW + LINE}px`]);
  expect(list.el.querySelectorAll('[role="option"]').length).toBeLessThan(60);
});
