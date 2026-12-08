// The parts of the window, and the windows over it, as people who use a
// screen reader or only a keyboard expect them: F6 and Shift+F6 move
// between the parts of the window (the toolbar, the document, a panel
// beside it), as in most desktop apps, and every window opened over the
// app is a dialog with a name. Both are decided here, once, so a new
// panel or window gets them without asking.
import { announce } from "./announce";

/** What counts as a part of the window: anything marked `data-region`
 *  (its value is the name said), and the app's standing parts. */
const PARTS: [selector: string, name: string][] = [
  ["[data-region]", ""],
  [".app-bar, .doc-bar", "Toolbar"],
  [".editor-center", "Document"],
  [".editor-body > :not(.editor-center)", "Panel"],
  [".home-scroll", "Documents"],
];

const FOCUSABLE = 'button, [href], input, select, textarea, summary, [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';
const shown = (e: HTMLElement) => !e.closest("[hidden], [inert], .parked, [aria-hidden='true']") && (e.offsetParent !== null || e === document.body);

/** The parts of the window now, in the order they are on the page, with their names. */
export function regions(root: ParentNode = document): { el: HTMLElement; name: string }[] {
  const found = new Map<HTMLElement, string>();
  for (const [selector, name] of PARTS) {
    for (const el of root.querySelectorAll<HTMLElement>(selector)) {
      if (!found.has(el)) found.set(el, el.dataset.region || el.getAttribute("aria-label") || name);
    }
  }
  return [...found]
    .filter(([el]) => shown(el) && (el.matches(FOCUSABLE) || el.querySelector(FOCUSABLE)))
    .sort(([a], [b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1))
    .map(([el, name]) => ({ el, name }));
}

/** Move the keyboard to the next part of the window (or the one before). */
export function nextRegion(dir: 1 | -1): boolean {
  // A window over the app keeps the keyboard (Tab stays inside it).
  if (document.querySelector(".dialog-overlay")) return false;
  const all = regions();
  if (all.length < 2) return false;
  const at = all.findIndex((r) => r.el.contains(document.activeElement));
  const next = all[(at + dir + all.length) % all.length]!;
  // The document's own text first; else the part's first control.
  const target = next.el.matches(FOCUSABLE) ? next.el : (next.el.querySelector<HTMLElement>('[contenteditable="true"]') ?? [...next.el.querySelectorAll<HTMLElement>(FOCUSABLE)].find((e) => shown(e) && !(e as HTMLButtonElement).disabled));
  if (!target) return false;
  target.focus();
  announce(next.name);
  return true;
}

/** F6 and Shift+F6, everywhere in the app. */
export function watchRegions() {
  document.addEventListener("keydown", (e) => {
    if (e.key !== "F6" || e.ctrlKey || e.altKey || e.metaKey) return;
    if (nextRegion(e.shiftKey ? -1 : 1)) e.preventDefault();
  });
}

let ids = 0;

/** A window opened over the app is a dialog, named by its heading. */
export function asDialog(dialog: HTMLElement) {
  if (!dialog.hasAttribute("role")) dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-modal", "true");
  if (dialog.hasAttribute("aria-label") || dialog.hasAttribute("aria-labelledby")) return;
  const heading = dialog.querySelector<HTMLElement>("h1, h2, h3");
  if (!heading) return;
  heading.id ||= `dialog-title-${++ids}`;
  dialog.setAttribute("aria-labelledby", heading.id);
}
