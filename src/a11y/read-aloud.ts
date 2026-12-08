// A section enlarged over where it is (Ctrl+E), and read aloud with each
// word marked as it is said (Ctrl+R). What a section is called and what is
// said for it come from sections.ts, so every kind of block, and each new
// one, can be enlarged and read: a table by its rows, a diagram by its
// description in plain English beside the drawing.
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Section } from "./sections";
import { speak, wordsOf, type Speaking } from "./speech";

const hovered = new WeakMap<EditorView, HTMLElement | null>();

/** Keep track of what the pointer is over in this editor. Returns the undo. */
export function watchPointer(view: EditorView): () => void {
  const over = (e: Event) => hovered.set(view, e.target instanceof HTMLElement ? e.target : null);
  const out = () => hovered.set(view, null);
  view.dom.addEventListener("pointermove", over, { passive: true });
  view.dom.addEventListener("pointerleave", out);
  return () => {
    view.dom.removeEventListener("pointermove", over);
    view.dom.removeEventListener("pointerleave", out);
    close();
  };
}

/** The index of the top-level block the pointer is over, if it is over one. */
export function pointed(view: EditorView): number | null {
  let el = hovered.get(view) ?? null;
  if (!el?.isConnected || !view.dom.contains(el) || el === view.dom) return null;
  while (el.parentElement && el.parentElement !== view.dom) el = el.parentElement;
  try {
    const pos = view.posAtDOM(el, 0);
    return view.state.doc.resolve(Math.min(pos, view.state.doc.content.size)).index(0);
  } catch {
    return null;
  }
}

interface Open {
  card: HTMLElement;
  speaking: Speaking | null;
  /** The block it stands over. */
  over: HTMLElement | null;
  index: number;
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

/** Show `section` enlarged over where it is; with `aloud`, read it. Asked
 *  again for the section already shown, it is taken away (or its reading
 *  stopped). */
export function enlarge(view: EditorView, section: Section, aloud: boolean) {
  if (open?.index === section.index) {
    const wasReading = !!open.speaking;
    close();
    if (wasReading || !aloud) return;
  }
  close();
  const block = view.nodeDOM(section.pos);
  const over = block instanceof HTMLElement ? block : null;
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
  const at = over?.getBoundingClientRect() ?? view.dom.getBoundingClientRect();
  const width = Math.min(window.innerWidth - 24, Math.max(at.width * 1.25, 480));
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
  const mine: Open = { card, speaking: null, over, index: section.index, undo };
  open = mine;
  if (!aloud) return;
  card.classList.add("reading");
  status.textContent = "Reading aloud. Esc or Ctrl+R stops.";
  let now: HTMLElement | null = null;
  mine.speaking = speak(
    section.spoken,
    (i) => {
      now?.classList.remove("now");
      now = spans[i] ?? null;
      now?.classList.add("now");
      now?.scrollIntoView?.({ block: "nearest" });
    },
    (why) => {
      if (open !== mine) return;
      mine.speaking = null;
      reading = false;
      now?.classList.remove("now");
      card.classList.remove("reading");
      status.textContent = typeof why === "object" ? `Couldn't read this aloud: ${why.failed}` : "";
    },
  );
}
