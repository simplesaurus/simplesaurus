/** Install only on the mounted document, never on a prepared screen. Measure
 * the labelled row before paint, even when its last measurement hid labels. */
export function fitToolbarLabels(bar: HTMLElement): () => void {
  const root = document.documentElement;
  let frame = 0;
  const fit = () => {
    frame = 0;
    if (root.dataset.toolbarLabels === "false") {
      bar.toggleAttribute("data-compact", true);
      return;
    }
    bar.removeAttribute("data-compact");
    bar.toggleAttribute("data-compact", bar.scrollWidth > bar.clientWidth);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(fit); };
  // Only the available width matters. Do not feed label or row height
  // changes back into the measurement, or observe our own compact flag.
  let width = -1;
  const resize = new ResizeObserver(([entry]) => {
    if (entry && entry.contentRect.width !== width) {
      width = entry.contentRect.width;
      schedule();
    }
  });
  resize.observe(bar);
  const changes = new MutationObserver(schedule);
  changes.observe(bar, { subtree: true, childList: true, characterData: true, attributeFilter: ["class", "style", "hidden"] });
  changes.observe(root, { attributeFilter: ["data-toolbar-labels", "data-ui-font", "data-frame", "data-zen-hides", "class", "style"] });
  document.fonts.addEventListener("loadingdone", schedule);
  window.addEventListener("simplesaurus:ui-scale", schedule);
  fit();
  return () => {
    resize.disconnect();
    changes.disconnect();
    document.fonts.removeEventListener("loadingdone", schedule);
    window.removeEventListener("simplesaurus:ui-scale", schedule);
    cancelAnimationFrame(frame);
  };
}
