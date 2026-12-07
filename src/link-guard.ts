// No link ever takes the window away from Simplesaurus. A press on a link
// that nothing in the app deals with would otherwise be the web view's
// own: it would load the address in place of the app, with no way back
// but closing it. (Links in a document being typed in are never pressed
// that way; those in one that can only be read are: the guide, a
// document a member may only view, one still opening.)
//
// So every press on a link is stopped from loading anything. Then, for a
// plain press on a link that isn't in text being typed in, if no other
// part of the app took it (its own handler calls preventDefault), a web
// address, mail address or telephone number opens outside the app.
// Anything else does nothing: a press in a document being edited puts the
// cursor there as before, and a right or middle press opens nothing.

import { mayOpen, openExternal } from "./open-external";

const taken = new WeakSet<Event>();

/** The link a press is on that would load something: not one that only
 *  moves within the page ("#heading"). */
function linkOf(e: Event): HTMLAnchorElement | null {
  const a = (e.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
  if (!a || (a.getAttribute("href") ?? "").startsWith("#")) return null;
  return a;
}

function first(e: MouseEvent) {
  if (!linkOf(e)) return;
  e.preventDefault();
  // From here on, a handler's preventDefault says "this press is mine".
  e.preventDefault = () => void taken.add(e);
}

function last(e: MouseEvent) {
  const a = linkOf(e);
  if (!a || taken.has(e) || a.isContentEditable) return;
  // (A relative address resolves to the app's own: not one to open.)
  if (mayOpen(a.href) && new URL(a.href).origin !== location.origin) void openExternal(a.href);
}

/** Guard `target` (the window): call once, before anything else listens. */
export function guardLinks(target: EventTarget = window) {
  // (A middle press is an "auxclick": it too would load the link.)
  for (const type of ["click", "auxclick"] as const) target.addEventListener(type, first as EventListener, true);
  target.addEventListener("click", last as EventListener);
}
