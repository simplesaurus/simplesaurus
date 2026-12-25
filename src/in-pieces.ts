// A long list put on the page in pieces: the first piece at once, whatever
// the list's length, and each next one as the end of the last comes near.
// What isn't there yet is said, with a button that brings it (for the
// keyboard and screen readers, which don't scroll).

import { h } from "./ui";

/** More than a large screen of cards. */
export const PIECE = 60;

/** Fill `list` with what `make` gives for each of `items`, a piece at a
 *  time. `start`: how many to begin with (a list drawn again where it was
 *  left); `drawn` is told how many are there after each piece. */
export function fillInPieces<T>(list: HTMLElement, items: readonly T[], make: (item: T) => HTMLElement, { start = PIECE, drawn = () => {} }: { start?: number; drawn?: (count: number) => void } = {}) {
  let count = 0;
  const button = h("button", { class: "text-button", type: "button" });
  const more = h("div", { class: "more-below" }, button);
  const watching = typeof IntersectionObserver === "undefined" ? null : new IntersectionObserver((seen) => seen.some((e) => e.isIntersecting) && next(PIECE), AHEAD);
  const next = (size: number) => {
    // The list was filled again with something else meanwhile.
    if (count && more.parentElement !== list) return void watching?.disconnect();
    const piece = items.slice(count, count + size).map(make);
    count += piece.length;
    if (more.parentElement === list) more.before(...piece);
    else list.replaceChildren(...piece);
    drawn(count);
    watching?.disconnect();
    if (count >= items.length) return more.remove();
    button.textContent = `Show more (${(items.length - count).toLocaleString()} not shown yet)`;
    if (more.parentElement !== list) list.append(more);
    // Watched afresh: told again even if it is still in view.
    watching?.observe(more);
  };
  button.addEventListener("click", () => {
    const at = count;
    next(PIECE);
    (list.children[at] as HTMLElement | undefined)?.focus();
  });
  next(Math.max(PIECE, start));
}

/** The next piece is made this far before its place is in view.
 *  (`scrollMargin`: inside a scrolling area; an engine without it makes
 *  the piece as the end of the list shows.) */
const AHEAD: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: "1200px 0px", scrollMargin: "1200px 0px" };
