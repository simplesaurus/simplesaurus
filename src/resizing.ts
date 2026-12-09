// While a side panel's edge is dragged (side-panel.ts), the document
// reflows at every move, which the browser does quickly; what isn't quick
// is the editor's own measuring that a new width sets off (pages placed
// again, culled blocks forgotten, the minimap and margin redrawn). That
// waits until the edge is let go, and is then done once.

let on = false;
let cover: HTMLElement | null = null;
const waiting = new Set<() => void>();

/** Is a panel's edge being dragged? */
export const resizing = () => on;

export function startResizing() {
  on = true;
  cover = document.createElement("div");
  cover.className = "resize-cover";
  document.body.append(cover);
}

export function endResizing() {
  on = false;
  cover?.remove();
  cover = null;
  const now = [...waiting];
  waiting.clear();
  for (const run of now) run();
}

/** Run `run` now, or once the drag ends (once however often it is asked). */
export function unlessResizing(run: () => void) {
  if (on) waiting.add(run);
  else run();
}
