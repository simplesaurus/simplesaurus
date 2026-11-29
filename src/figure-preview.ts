// Hovering a reference to a figure ("Figure 2", the figure_ref mark) shows
// the figure in a small card: its picture (an image, or a diagram's or
// chart's drawing) and its caption, so the reader needn't scroll to it.
// It waits and places itself as the citation card does (cite-preview.ts).

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import { figuresOf, type FigureInDoc } from "./figure-plugin";
import { flash } from "./references";
import { settings } from "./settings";

const REF = "span.figure-ref";
const OPEN_DELAY = 450;
const SWITCH_DELAY = 150;

/** The figure's picture, as the page shows it: the image the editor has
 *  loaded (its address already resolved for local files; not the empty
 *  image ProseMirror puts before an inline one), or the drawing's text.
 *  Null when there is none to show. */
function picture(view: EditorView, f: FigureInDoc): HTMLElement | null {
  if (f.imagePos === null) return null;
  const node = view.state.doc.nodeAt(f.imagePos);
  if (!node) return null;
  if (node.type.name === "code_block") {
    const pre = document.createElement("pre");
    pre.className = "figure-card-art";
    pre.textContent = node.textContent;
    return pre;
  }
  const shown = (view.nodeDOM(f.imagePos) as HTMLElement | null)?.querySelector<HTMLImageElement>("img:not(.ProseMirror-separator)");
  const src = shown?.currentSrc || shown?.src;
  if (!src) return null;
  const img = document.createElement("img");
  img.className = "figure-card-image";
  img.src = src;
  img.alt = shown!.alt;
  return img;
}

export const figurePreview = $prose(
  () =>
    new Plugin({
      key: new PluginKey("figure-preview"),
      view(view: EditorView) {
        const card = document.createElement("div");
        card.className = "cite-card figure-card";
        card.hidden = true;
        card.setAttribute("role", "tooltip");
        document.body.append(card);
        let hideTimer = 0;
        let showTimer = 0;
        let shownFor: HTMLElement | null = null;

        const hide = () => {
          card.hidden = true;
          shownFor = null;
        };
        const hideSoon = () => {
          clearTimeout(hideTimer);
          hideTimer = window.setTimeout(hide, 220);
        };

        const scroller = view.dom.closest<HTMLElement>(".editor-root");
        const place = () => {
          if (card.hidden || !shownFor) return;
          if (!shownFor.isConnected) return hide();
          const r = shownFor.getBoundingClientRect();
          const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
          if (r.bottom < box.top || r.top > box.bottom) return hide();
          const below = r.bottom + 6;
          const h = card.offsetHeight;
          card.style.top = `${below + h > window.innerHeight - 8 ? Math.max(8, r.top - h - 6) : below}px`;
          card.style.left = `${Math.max(8, Math.min(r.left - 16, window.innerWidth - card.offsetWidth - 8))}px`;
        };

        const show = (ref: HTMLElement) => {
          clearTimeout(hideTimer);
          if (shownFor === ref && !card.hidden) return;
          shownFor = ref;
          const f = figuresOf(view.state.doc).find((x) => x.id === ref.dataset.figure);
          if (!f) {
            const gone = document.createElement("div");
            gone.className = "cite-card-body";
            gone.textContent = "This figure isn't in the document any more.";
            card.replaceChildren(gone);
          } else {
            const pic = picture(view, f);
            const caption = document.createElement("div");
            caption.className = "figure-card-caption";
            const label = document.createElement("em");
            label.textContent = `Figure ${f.number}.`;
            caption.append(label, f.caption ? ` ${f.caption}` : "");
            const go = document.createElement("button");
            go.className = "cite-card-go";
            go.textContent = "Go to figure";
            go.title = "Scroll to the figure in the document";
            go.addEventListener("mousedown", (e) => e.preventDefault());
            go.addEventListener("click", () => {
              hide();
              flash(view, f.imagePos ?? f.captionPos);
            });
            const actions = document.createElement("div");
            actions.className = "cite-card-actions";
            actions.append(go);
            card.replaceChildren(...(pic ? [pic] : []), caption, actions);
            // A drawing wider than the card is scaled down to fit, as on the page.
            if (pic?.tagName === "PRE") {
              card.hidden = false;
              const room = card.clientWidth - 28;
              if (pic.scrollWidth > room) pic.style.zoom = String(room / pic.scrollWidth);
            }
            // An image still loading changes the card's height: place it again.
            if (pic instanceof HTMLImageElement && !pic.complete) pic.addEventListener("load", place, { once: true });
          }
          card.hidden = false;
          place();
        };

        const onOver = (e: MouseEvent) => {
          const ref = (e.target as HTMLElement).closest<HTMLElement>(REF);
          if (!ref || !settings.figurePreview) return;
          clearTimeout(showTimer);
          clearTimeout(hideTimer);
          if (shownFor === ref && !card.hidden) return;
          showTimer = window.setTimeout(() => show(ref), card.hidden ? OPEN_DELAY : SWITCH_DELAY);
        };
        const onOut = (e: MouseEvent) => {
          const ref = (e.target as HTMLElement).closest(REF);
          if (!ref || ref.contains(e.relatedTarget as Node)) return;
          clearTimeout(showTimer);
          if (!card.contains(e.relatedTarget as Node)) hideSoon();
        };
        // Touch screens have no hover: a tap on a reference opens its card.
        const onTap = (e: PointerEvent) => {
          if (e.pointerType === "mouse") return;
          const ref = (e.target as HTMLElement).closest<HTMLElement>(REF);
          if (ref && view.dom.contains(ref) && settings.figurePreview) {
            clearTimeout(showTimer);
            clearTimeout(hideTimer);
            show(ref);
          } else if (!card.contains(e.target as Node)) hide();
        };
        const onScroll = () => place();
        card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
        card.addEventListener("mouseleave", hideSoon);
        view.dom.addEventListener("mouseover", onOver);
        view.dom.addEventListener("mouseout", onOut);
        document.addEventListener("pointerup", onTap);
        scroller?.addEventListener("scroll", onScroll, { passive: true });
        window.addEventListener("resize", onScroll);

        return {
          update(v, prev) {
            if (v.state.doc !== prev.doc && shownFor && !document.contains(shownFor)) hide();
          },
          destroy() {
            clearTimeout(hideTimer);
            clearTimeout(showTimer);
            view.dom.removeEventListener("mouseover", onOver);
            view.dom.removeEventListener("mouseout", onOut);
            document.removeEventListener("pointerup", onTap);
            scroller?.removeEventListener("scroll", onScroll);
            window.removeEventListener("resize", onScroll);
            card.remove();
          },
        };
      },
    }),
);
