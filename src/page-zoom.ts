// How much the pages are scaled down to fit a narrow window (1: not at all),
// by a transform on the editor (pagination.ts fitPages).
// On-screen measurements (getBoundingClientRect) are scaled by it; layout
// offsets (offsetTop) and the page layout's own sizes aren't, so code that
// measures rectangles divides by it.
export let pageZoom = 1;
export function setPageZoom(z: number) {
  pageZoom = z;
}
