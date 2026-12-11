// Anything enlarged over where it is (Ctrl+E), and read aloud with each
// word marked as it is said (Ctrl+R). It shows and says what a screen
// reader is given: for a block of a document, its section (sections.ts: a
// table by its rows, a diagram by its description beside the drawing); for
// a button, a field or a line of text anywhere else, its name, what it is
// and its state (element.ts).
import type { EditorView } from "@milkdown/kit/prose/view";
import { sectionAt } from "./sections";
import { describeElement } from "./element";
import { speak, wordsOf, type Speaking } from "./speech";

/** What the pointer is over, anywhere in the window. */
let hovered: HTMLElement | null = null;
/** The editors that are open: a block of theirs is a section (sections.ts). */
const editors = new Set<EditorView>();

/** An editor opened: its blocks can be enlarged and read as sections. Returns the undo. */
export function watchPointer(view: EditorView): () => void {
  editors.add(view);
  return () => {
    editors.delete(view);
    close();
  };
}

/** The index of the top-level block of `view` that `el` is in, if it is in one. */
function blockOf(view: EditorView, el: HTMLElement | null): number | null {
  if (!el?.isConnected || !view.dom.contains(el) || el === view.dom) return null;
  while (el.parentElement && el.parentElement !== view.dom) el = el.parentElement;
  try {
    const pos = view.posAtDOM(el, 0);
    return view.state.doc.resolve(Math.min(pos, view.state.doc.content.size)).index(0);
  } catch {
    return null;
  }
}

/** The index of the top-level block the pointer is over, if it is over one. */
export const pointed = (view: EditorView): number | null => blockOf(view, hovered);

/** What can be enlarged and read: a section of a document, or a control
 *  or piece of text anywhere else, each with the name and words a screen
 *  reader is given for it. */
export interface Target {
  /** What it is, to tell the same thing asked for twice. */
  key: unknown;
  name: string;
  spoken: string;
  art?: string;
  /** The element it stands over. */
  over: HTMLElement | null;
}

/** The target at `el`: a document's section, unless `el` is a control drawn into the document. */
export function targetAt(el: HTMLElement | null): Target | null {
  if (!el?.isConnected || el.closest(".read-aloud")) return null;
  for (const view of editors) {
    if (!view.dom.contains(el)) continue;
    // A button drawn into the document (a diagram's Edit, a decision's Choose) is itself.
    if (el.closest("button, [role=button], summary") && view.dom.contains(el.closest("button, [role=button], summary"))) break;
    const index = blockOf(view, el);
    const section = index === null ? null : sectionAt(view.state.doc, index);
    if (!section) return null;
    const block = view.nodeDOM(section.pos);
    return { key: section.node, name: section.name, spoken: section.spoken, ...(section.art ? { art: section.art } : {}), over: block instanceof HTMLElement ? block : null };
  }
  const d = describeElement(el);
  return d && { key: d.el, name: d.role || "Text", spoken: d.spoken, over: d.el };
}

/** Longer than this, Ctrl+E is being held (milliseconds). */
export const HOLD = 1000;
let heldSince: number | null = null;
/** The time (a test sets its own). */
export const clock = { now: () => performance.now() };

/** What a press of Ctrl+E (or Ctrl+R, `aloud`) does, given whether something
 *  is enlarged now and whether it is being read: an enlarged window is
 *  closed by Ctrl+E, and by Ctrl+R when it is reading; otherwise one opens
 *  (Ctrl+R on a window that is only shown starts reading). */
export function pressed(aloud: boolean, isOpen: boolean, reading: boolean): "close" | "open" {
  if (!isOpen) return "open";
  return !aloud || reading ? "close" : "open";
}

/** Ctrl+E and Ctrl+R, everywhere in the app: what the pointer is over, or
 *  from the keyboard alone, what the keyboard is on. */
export function watchReading() {
  // (Over an icon, the pointer is on a part of its drawing: the element that holds it is what counts.)
  const element = (t: EventTarget | null): HTMLElement | null => {
    let el = t instanceof Element ? t : null;
    while (el && !(el instanceof HTMLElement)) el = el.parentElement;
    return el;
  };
  document.addEventListener("pointermove", (e) => (hovered = element(e.target)), { passive: true, capture: true });
  document.documentElement.addEventListener("pointerleave", () => (hovered = null));
  document.addEventListener(
    "keydown",
    (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
      const k = e.key.toLowerCase();
      if (k !== "r" && k !== "e") return;
      // (Taken either way: Ctrl+R would otherwise load the app again.)
      e.preventDefault();
      e.stopPropagation();
      // Held down, the key repeats: one press is one ask.
      if (e.repeat) return;
      const choice = pressed(k === "r", !!open, !!open?.speaking);
      if (choice === "close") return close();
      if (k === "e") heldSince = clock.now();
      const focused = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      // In a document with the keyboard, and no pointer over anything: the block the cursor is in.
      const cursor = () => {
        for (const view of editors) if (view.hasFocus()) return targetAt(view.domAtPos(view.state.selection.from).node.parentElement ?? null) ?? targetAt(view.domAtPos(view.state.selection.from).node as HTMLElement);
        return targetAt(focused);
      };
      const target = targetAt(hovered) ?? cursor();
      if (target) enlarge(target, k === "r");
    },
    true,
  );
  // Ctrl+E held for more than a second is a look while it is held: letting go takes it away.
  const letGo = (e: KeyboardEvent) => {
    if (heldSince === null || (e.key.toLowerCase() !== "e" && e.key !== "Control" && e.key !== "Meta")) return;
    const held = clock.now() - heldSince;
    heldSince = null;
    if (held > HOLD && open && !open.speaking) close();
  };
  document.addEventListener("keyup", letGo, true);
  window.addEventListener("blur", () => (heldSince = null));
}

interface Open {
  card: HTMLElement;
  speaking: Speaking | null;
  /** The element it stands over. */
  over: HTMLElement | null;
  key: unknown;
  undo: () => void;
}
let open: Open | null = null;

/** Take the enlarged section away, and stop reading. */
export function close() {
  const o = open;
  if (!o) return;
  open = null;
  o.speaking?.stop();
  o.undo();
  o.card.remove();
}

const inside = (r: DOMRect, x: number, y: number, room = 12) => x >= r.left - room && x <= r.right + room && y >= r.top - room && y <= r.bottom + room;

/** Show `target` enlarged over where it is; with `aloud`, read it. Asked
 *  again for what is already shown, it is taken away (or its reading
 *  stopped). */
export function enlarge(target: Target, aloud: boolean) {
  if (open && open.key === target.key) {
    const wasReading = !!open.speaking;
    close();
    if (wasReading || !aloud) return;
  }
  close();
  const section = target;
  const over = target.over;
  const card = document.createElement("div");
  card.className = "read-aloud";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", `${aloud ? "Reading aloud" : "Enlarged"}: ${section.name}`);
  const title = document.createElement("div");
  title.className = "read-aloud-title";
  title.textContent = section.name;
  const body = document.createElement("div");
  body.className = "read-aloud-text";
  if (section.art) {
    const art = document.createElement("pre");
    art.className = "read-aloud-art";
    art.textContent = section.art;
    // (The drawing is for the eye; its description, below, is what is said.)
    art.setAttribute("aria-hidden", "true");
    card.append(title, art, body);
    // Looked at, the drawing is the thing: its description is the small print. Read, the description is.
    card.classList.add(aloud ? "art-read" : "art-looked");
  } else card.append(title, body);
  // Each word its own element, to be marked as it is said.
  const spans = wordsOf(section.spoken).map((w) => {
    const s = document.createElement("span");
    s.className = "read-word";
    s.textContent = w.text;
    body.append(s, " ");
    return s;
  });
  const status = document.createElement("div");
  status.className = "read-aloud-status";
  card.append(status);
  document.body.append(card);

  // Over where the section is: the same top, as wide as the window allows, kept on the screen.
  const at = over?.getBoundingClientRect() ?? new DOMRect(window.innerWidth / 4, window.innerHeight / 4, window.innerWidth / 2, 0);
  const most = window.innerWidth - 24;
  let width = Math.min(most, Math.max(at.width * 1.25, 360));
  const art = card.querySelector<HTMLElement>(".read-aloud-art");
  if (art) {
    // The drawing as big as the window has room for (half as big again as the text at most), and never smaller than it is in the document.
    card.style.width = `${most}px`;
    const was = over ? Number.parseFloat(getComputedStyle(over.querySelector(".cm-content, pre, code") ?? over).fontSize) || 14 : 14;
    const natural = art.scrollWidth || 1;
    const size = Number.parseFloat(getComputedStyle(art).fontSize) || 16;
    const fits = (size * (most - 56)) / natural;
    art.style.fontSize = `${Math.max(was, Math.min(size, fits))}px`;
    width = Math.min(most, Math.max(width, art.scrollWidth + 56));
  }
  card.style.width = `${width}px`;
  card.style.left = `${Math.max(12, Math.min(at.left - (width - at.width) / 2, window.innerWidth - width - 12))}px`;
  card.style.top = `${Math.max(12, Math.min(at.top - 8, window.innerHeight - card.offsetHeight - 12))}px`;

  // Without reading (or once it has finished), it stays while the pointer is over it or its section.
  let reading = aloud;
  const onMove = (e: PointerEvent) => {
    if (reading || !open) return;
    const rects = [card.getBoundingClientRect(), ...(over?.isConnected ? [over.getBoundingClientRect()] : [])];
    if (!rects.some((r) => inside(r, e.clientX, e.clientY))) close();
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    close();
  };
  const onPress = (e: PointerEvent) => !card.contains(e.target as Node) && close();
  document.addEventListener("pointermove", onMove, { passive: true });
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPress, true);
  const undo = () => {
    document.removeEventListener("pointermove", onMove);
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onPress, true);
  };
  const mine: Open = { card, speaking: null, over, key: target.key, undo };
  open = mine;
  if (!aloud) return;
  card.classList.add("reading");
  status.textContent = "Reading aloud. Esc or Ctrl+R stops.";
  let marked: HTMLElement[] = [];
  mine.speaking = speak(
    section.spoken,
    (first, last) => {
      for (const word of marked) word.classList.remove("now");
      marked = spans.slice(first, last + 1);
      for (const word of marked) word.classList.add("now");
      marked[0]?.scrollIntoView?.({ block: "nearest" });
    },
    (why) => {
      if (open !== mine) return;
      mine.speaking = null;
      reading = false;
      for (const word of marked) word.classList.remove("now");
      card.classList.remove("reading");
      status.textContent = typeof why === "object" ? `Couldn't read this aloud: ${why.failed}` : "";
    },
  );
}
