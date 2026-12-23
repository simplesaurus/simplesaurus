// @vitest-environment jsdom
// A long list is put on the page in pieces (src/in-pieces.ts).
import { afterEach, expect, it, vi } from "vitest";
import { fillInPieces, PIECE } from "../src/in-pieces";

afterEach(() => vi.unstubAllGlobals());

const card = (n: number) => Object.assign(document.createElement("article"), { textContent: `card ${n}`, tabIndex: 0 });
const numbers = (n: number) => Array.from({ length: n }, (_, i) => i);
const cards = (list: Element) => [...list.querySelectorAll("article")].map((e) => e.textContent);
const button = (list: Element) => list.querySelector<HTMLButtonElement>(".more-below button");

it("makes no more of a list of 10,000 than of a short one, and says how many are left", () => {
  const list = document.createElement("div");
  const make = vi.fn(card);
  fillInPieces(list, numbers(10_000), make);
  expect(make).toHaveBeenCalledTimes(PIECE);
  expect(button(list)!.textContent).toContain((10_000 - PIECE).toLocaleString());
});

it("has every item, once and in order, when all of it has been asked for, and gives the first new one the focus", () => {
  const list = document.createElement("div");
  document.body.append(list);
  fillInPieces(list, numbers(150), card);
  button(list)!.click();
  expect(document.activeElement!.textContent).toBe(`card ${PIECE}`);
  while (button(list)) button(list)!.click();
  expect(cards(list)).toEqual(numbers(150).map((n) => `card ${n}`));
});

it("shows a short list whole, and an empty one empty", () => {
  const list = document.createElement("div");
  fillInPieces(list, numbers(3), card);
  expect(list.children).toHaveLength(3);
  fillInPieces(list, [], card);
  expect(list.children).toHaveLength(0);
});

it("goes on as the end comes near, and a list filled again isn't added to by the one before", () => {
  const seen: (() => void)[] = [];
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(cb: (e: { isIntersecting: boolean }[]) => void) {
        seen.push(() => cb([{ isIntersecting: true }]));
      }
      observe() {}
      disconnect() {}
    },
  );
  const list = document.createElement("div");
  fillInPieces(list, numbers(500), card);
  seen[0]!();
  expect(cards(list)).toHaveLength(2 * PIECE);
  fillInPieces(list, numbers(200), card, { start: 90 });
  seen[0]!();
  expect(cards(list)).toEqual(numbers(90).map((n) => `card ${n}`));
});
