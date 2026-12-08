// The small popups that say what a button does when the pointer rests on
// it (Settings → Editor → Accessibility). They are the browser's own, made
// from each element's `title`, so turning them off takes the titles off
// the page; each is kept (as `data-hint`) and its element keeps its name
// for a screen reader, so only the popup goes. Whatever is added to the
// page later is treated the same, with nothing to remember where a button
// is made.
import { nameOf } from "./element";

let watching: MutationObserver | null = null;

/** How many times each element's title has been taken off: something that
 *  keeps putting its title back is left to it, so the two never go round. */
const taken = new WeakMap<HTMLElement, number>();
const ENOUGH = 8;

function hide(el: HTMLElement) {
  const hint = el.getAttribute("title");
  if (hint === null) return;
  // The document's own text is the editor's to draw: it puts back whatever is
  // changed under it. Only what is drawn into a document (buttons) is touched.
  if (el.closest(".ProseMirror") && !el.closest('[contenteditable="false"]')) return;
  const times = (taken.get(el) ?? 0) + 1;
  taken.set(el, times);
  if (times > ENOUGH) return;
  el.removeAttribute("title");
  if (!hint) return;
  // A button whose only name was its title still has one.
  if (!el.hasAttribute("aria-label") && !nameOf(el)) el.setAttribute("aria-label", hint);
  el.dataset.hint = hint;
}

const within = (root: ParentNode) => root.querySelectorAll<HTMLElement>("[title]").forEach(hide);

/** Show the popups (`on`), or keep them off the page from now on. */
export function hoverHints(on: boolean) {
  if (typeof document === "undefined" || typeof MutationObserver !== "function") return;
  if (on) {
    if (!watching) return;
    watching.disconnect();
    watching = null;
    document.querySelectorAll<HTMLElement>("[data-hint]").forEach((el) => {
      if (!el.hasAttribute("title")) el.setAttribute("title", el.dataset.hint ?? "");
      delete el.dataset.hint;
    });
    return;
  }
  if (watching) return;
  within(document);
  watching = new MutationObserver((changes) => {
    for (const c of changes) {
      if (c.type === "attributes") hide(c.target as HTMLElement);
      else
        c.addedNodes.forEach((n) => {
          if (!(n instanceof HTMLElement)) return;
          hide(n);
          within(n);
        });
    }
  });
  watching.observe(document.documentElement, { subtree: true, childList: true, attributes: true, attributeFilter: ["title"] });
}
