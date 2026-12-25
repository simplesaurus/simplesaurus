// Dragging a document card, or a folder's tab, onto a folder tab, drawn by
// the app itself (the browser's own drag and drop can't scroll the page in
// WebKitGTK, and looks like a faded screenshot). What is dragged is lifted
// and tilted as if held, a dashed outline keeps its place, holding it near
// the top or bottom of the window scrolls, and holding it over a folder's
// tab opens that folder.
//
// To make another kind of thing draggable onto the tabs: add it to
// `Dragged`, and say in folder-tabs.ts (`accepts`) which tabs take it.

/** What is in hand. */
export type Dragged = { kind: "doc"; id: string } | { kind: "folder"; path: string };

/** What the folder tabs on screen do with what is dragged (set by folderTabs). */
export const dropTargets = {
  /** Would this tab take it? */
  accepts: (_item: Dragged, _tab: HTMLElement): boolean => false,
  /** Let go over this tab. */
  drop: (_item: Dragged, _tab: HTMLElement) => {},
  peek: (_folder: string) => {},
};

/** What takes a drop: a folder's tab, and a folder's row or its name
 *  in the path on the desk (home-desk.ts). */
const TARGETS = ".folder-tab[data-folder], .desk-row[data-folder], .desk-head[data-folder], .desk-crumb[data-folder]";
const EDGE = 90; // px from the top or bottom of the scrolling area
const SPRING = 900; // ms held over a folder before it opens

/** Let `card` (which shows `item`) be dragged with the mouse. */
export function makeDraggable(card: HTMLElement, item: Dragged, scroller: () => HTMLElement | null) {
  // A button that can be dragged acts when let go, not at the press (ui.ts installFastPress).
  card.dataset.handDrag = "";
  card.addEventListener("pointerdown", (down) => {
    if (down.button !== 0 || down.pointerType === "touch") return;
    // A press on something of its own inside it (a button, a field) is
    // that thing's. (A folder's tab is itself a button.)
    const inner = (down.target as HTMLElement).closest("button, a, input, [role=button]");
    if (inner && inner !== card) return;
    let drag: ReturnType<typeof begin> | null = null;
    const move = (e: PointerEvent) => {
      if (!drag) {
        // A click, until the mouse has really moved.
        if (Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) < 6) return;
        drag = begin(card, item, down, scroller);
      }
      drag.move(e.clientX, e.clientY);
    };
    const finish = (commit: boolean) => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key, true);
      if (!drag) return;
      drag.end(commit);
      // The click that follows letting go isn't an "open this document".
      const swallow = (e: Event) => {
        e.stopPropagation();
        e.preventDefault();
      };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    };
    const up = () => finish(true);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape" && drag) {
        e.preventDefault();
        finish(false);
      }
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key, true);
  });
}

function begin(card: HTMLElement, item: Dragged, down: PointerEvent, scroller: () => HTMLElement | null) {
  const rect = card.getBoundingClientRect();
  // In hand, the card rides small, just below and to the right of the
  // pointer, so the pointer and the tab under it stay in sight.
  const dx = -16;
  const dy = -18;
  // The card in hand: a copy that follows the mouse.
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.classList.add("drag-ghost", `drag-${item.kind}`);
  ghost.removeAttribute("tabindex");
  Object.assign(ghost.style, { width: `${rect.width}px`, height: `${rect.height}px`, left: "0px", top: "0px", transformOrigin: "0 0", translate: `${rect.left}px ${rect.top}px` });
  document.body.append(ghost);
  // Where it was: a dashed outline.
  card.classList.add("drag-placeholder");
  document.body.classList.add("dragging-doc");
  // Pressing on the card began a text selection, which would grow across
  // the page as the card moves: clear it, and start no other until the
  // card is let go.
  getSelection()?.removeAllRanges();
  const noSelect = (e: Event) => e.preventDefault();
  document.addEventListener("selectstart", noSelect);
  let x = down.clientX;
  let y = down.clientY;
  const place = () => (ghost.style.translate = `${x - dx}px ${y - dy}px`);
  // Picked up: from where it lay to the pointer, shrinking and tilting.
  requestAnimationFrame(() => {
    ghost.classList.add("lifted");
    place();
  });

  // What's under the pointer: a folder tab, or nothing.
  let over: HTMLElement | null = null;
  let spring = 0;
  const hit = () => {
    const tab = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>(TARGETS) ?? null;
    const target = tab && dropTargets.accepts(item, tab) ? tab : null;
    if (target === over) return;
    over?.classList.remove("drop-target");
    clearTimeout(spring);
    over = target;
    over?.classList.add("drop-target");
    ghost.classList.toggle("over-target", !!over);
    if (over?.dataset.spring === "true") {
      const folder = over.dataset.folder!;
      spring = window.setTimeout(() => {
        dropTargets.peek(folder);
        over = null; // the tabs were drawn again
        hit();
      }, SPRING);
    }
  };

  // Near the top or bottom: scroll, faster the closer to the edge, for as
  // long as the card is held there.
  let frame = 0;
  const scroll = () => {
    frame = 0;
    const el = scroller();
    if (!el) return;
    const r = el.getBoundingClientRect();
    const top = Math.max(r.top, 0) + EDGE;
    const bottom = Math.min(r.bottom, window.innerHeight) - EDGE;
    const speed = y < top ? -Math.ceil(((top - y) / EDGE) * 18) : y > bottom ? Math.ceil(((y - bottom) / EDGE) * 18) : 0;
    if (!speed) return;
    const before = el.scrollTop;
    el.scrollBy(0, speed);
    if (el.scrollTop !== before) hit();
    frame = requestAnimationFrame(scroll);
  };

  return {
    move(nx: number, ny: number) {
      x = nx;
      y = ny;
      if (!getSelection()?.isCollapsed) getSelection()?.removeAllRanges();
      place();
      hit();
      if (!frame) frame = requestAnimationFrame(scroll);
    },
    end(commit: boolean) {
      document.removeEventListener("selectstart", noSelect);
      cancelAnimationFrame(frame);
      clearTimeout(spring);
      const target = commit ? over : null;
      over?.classList.remove("drop-target");
      document.body.classList.remove("dragging-doc");
      if (target) {
        // Into the folder: the card shrinks into its tab.
        const t = target.getBoundingClientRect();
        ghost.classList.add("dropping");
        ghost.style.translate = `${t.left + t.width / 2}px ${t.top + t.height / 2}px`;
        dropTargets.drop(item, target);
      } else {
        // Back where it came from.
        const r = card.getBoundingClientRect();
        ghost.classList.add("returning");
        ghost.classList.remove("lifted");
        ghost.style.translate = `${r.left}px ${r.top}px`;
      }
      setTimeout(() => {
        ghost.remove();
        card.classList.remove("drag-placeholder");
      }, 220);
    },
  };
}
