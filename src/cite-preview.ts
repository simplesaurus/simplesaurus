// Hovering a citation shows its bibliography entry in a small card, with
// working links, so the source can be opened without scrolling to the end.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { analyze, citationText, entryUrl, flash, infosFor, setNarrative } from "./references";
import { archivedCopy, archiveDate } from "./archive-store";
import { settings } from "./settings";
import { isAuthorDate } from "./citestyle";
import { NARRATIVE } from "./review/model";
import { openSourcePanel } from "./source-panel";

export async function openExternal(url: string) {
  try {
    const { openUrl } = await import("@tauri-apps/plugin-opener");
    await openUrl(url);
  } catch {
    window.open(url, "_blank", "noopener");
  }
}

/** The entry's inline content as DOM: emphasis, strong, code and links. */
export function renderEntry(def: PMNode): DocumentFragment {
  const frag = document.createDocumentFragment();
  def.descendants((n) => {
    if (n.isTextblock) {
      if (frag.childNodes.length) frag.append(document.createElement("br"));
      n.forEach((c) => {
        if (!c.isText) {
          if (c.type.name === "hard_break") frag.append(document.createElement("br"));
          return;
        }
        let node: Node = document.createTextNode(c.text!);
        for (const m of c.marks) {
          const tag = { emphasis: "em", strong: "strong", inlineCode: "code", strike_through: "s" }[m.type.name];
          if (tag) {
            const w = document.createElement(tag);
            w.append(node);
            node = w;
          } else if (m.type.name === "link") {
            const a = document.createElement("a");
            a.href = m.attrs.href;
            a.title = m.attrs.href;
            a.append(node);
            node = a;
          }
        }
        frag.append(node);
      });
      return false;
    }
    return true;
  });
  // Bare URLs that were never made into links become links too.
  const walker = document.createTreeWalker(frag, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const t of texts) {
    if (t.parentElement?.closest("a")) continue;
    const parts = t.data.split(/(https?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/);
    if (parts.length === 1) continue;
    t.replaceWith(
      ...parts.map((p, i) => {
        if (i % 2 === 0) return p;
        const a = document.createElement("a");
        a.href = p;
        a.textContent = p;
        return a;
      }),
    );
  }
  return frag;
}

export const citePreview = $prose(
  () =>
    new Plugin({
      key: new PluginKey("cite-preview"),
      view(view: EditorView) {
        const card = document.createElement("div");
        card.className = "cite-card";
        card.hidden = true;
        card.setAttribute("role", "tooltip");
        document.body.append(card);
        let hideTimer = 0;
        let shownFor: HTMLElement | null = null;

        const hide = () => {
          card.hidden = true;
          shownFor = null;
        };
        const hideSoon = () => {
          clearTimeout(hideTimer);
          hideTimer = window.setTimeout(hide, 220);
        };

        const show = (sup: HTMLElement) => {
          clearTimeout(hideTimer);
          if (shownFor === sup && !card.hidden) return;
          shownFor = sup;
          const label = sup.dataset.label ?? "";
          const { defs } = analyze(view.state.doc);
          const def = defs.get(label);
          const n = sup.dataset.n ?? "?";

          const head = document.createElement("div");
          head.className = "cite-card-head";
          head.innerHTML = `<span class="cite-card-n"></span><span class="cite-card-key"></span>`;
          head.querySelector(".cite-card-n")!.textContent = `[${n}]`;
          head.querySelector(".cite-card-key")!.textContent = label;
          const body = document.createElement("div");
          body.className = "cite-card-body";
          if (def && def.text) body.append(renderEntry(def.node));
          else if (def) body.textContent = "This entry is empty. Paste a URL into it to fill it in.";
          else body.textContent = `No bibliography entry for [^${label}] yet. Write one as “[^${label}]: …” on its own line.`;
          card.replaceChildren(head, body);

          // Author-date styles: choose how this one citation reads.
          const pos = refPos(sup);
          const style = settings.citationStyle;
          if (pos !== null && isAuthorDate(style)) {
            const node = view.state.doc.nodeAt(pos)!;
            const narrative = node.marks.some((m) => m.type.name === NARRATIVE);
            const forms = document.createElement("div");
            forms.className = "segmented cite-forms";
            forms.setAttribute("role", "radiogroup");
            forms.setAttribute("aria-label", "Citation form");
            for (const n of [false, true]) {
              const b = document.createElement("button");
              b.textContent = citationText(style, label, infosFor(view.state.doc).get(label), n);
              b.title = n ? "Narrative: part of the sentence" : "Parenthetical: after the claim";
              b.setAttribute("role", "radio");
              b.setAttribute("aria-checked", String(n === narrative));
              b.addEventListener("mousedown", (e) => e.preventDefault());
              b.addEventListener("click", () => {
                setNarrative(view, pos, n);
                shownFor = null;
                const again = view.nodeDOM(pos) as HTMLElement | null;
                if (again) show(again);
              });
              forms.append(b);
            }
            card.append(forms);
          }
          const actions = document.createElement("div");
          actions.className = "cite-card-actions";
          const source = def ? entryUrl(def.node) : null;
          const copy = source ? archivedCopy(view.state.doc, source) : null;
          if (copy) {
            const a = document.createElement("a");
            a.className = "cite-card-archived";
            a.href = copy;
            a.textContent = archiveDate(copy) ? `Archived ${archiveDate(copy)}` : "Archived copy";
            a.title = copy;
            actions.append(a);
          }
          if (source) {
            // The source itself, beside the document.
            const beside = document.createElement("button");
            beside.className = "cite-card-go";
            beside.textContent = "Open beside";
            beside.title = "Show the source in a panel next to the document";
            beside.addEventListener("mousedown", (e) => e.preventDefault());
            beside.addEventListener("click", () => {
              hide();
              void openSourcePanel({ url: source, title: def ? def.node.textContent.slice(0, 140) : undefined, archived: copy, label });
            });
            actions.prepend(beside);
          }
          if (def) {
            const go = document.createElement("button");
            go.className = "cite-card-go";
            go.textContent = "Go to entry";
            go.addEventListener("mousedown", (e) => e.preventDefault());
            go.addEventListener("click", () => {
              hide();
              flash(view, def.pos);
            });
            actions.prepend(go);
          }
          if (view.editable) {
            const ed = document.createElement("button");
            ed.className = "cite-card-go";
            ed.textContent = def ? "Edit" : "Add details";
            ed.title = "Change this citation's details";
            ed.addEventListener("mousedown", (e) => e.preventDefault());
            ed.addEventListener("click", () => {
              hide();
              void import("./cite-dialog").then((m) => m.openCiteDialog(view, { label }));
            });
            actions.append(ed);
          }
          if (actions.childElementCount) card.append(actions);

          card.hidden = false;
          place();
        };

        // Next to its citation, and with it as the page scrolls; it goes
        // once the citation leaves the visible part of the document.
        const scroller = view.dom.closest<HTMLElement>(".editor-root");
        const place = () => {
          if (card.hidden || !shownFor) return;
          if (!shownFor.isConnected) return hide();
          const r = shownFor.getBoundingClientRect();
          const box = scroller?.getBoundingClientRect() ?? { top: 0, bottom: window.innerHeight };
          if (r.bottom < box.top || r.top > box.bottom) return hide();
          const below = r.bottom + 6;
          const h = card.offsetHeight;
          card.style.top = `${below + h > window.innerHeight - 8 ? r.top - h - 6 : below}px`;
          card.style.left = `${Math.max(8, Math.min(r.left - 16, window.innerWidth - card.offsetWidth - 8))}px`;
        };

        const refPos = (sup: HTMLElement): number | null => {
          try {
            const p = view.posAtDOM(sup, 0);
            for (const q of [p, p - 1]) if (view.state.doc.nodeAt(q)?.type.name === "footnote_reference") return q;
          } catch {
            /* not in the document any more */
          }
          return null;
        };

        // The card waits until the pointer rests on a citation, so sweeping
        // the mouse across a page doesn't flash a card for every citation it
        // passes. Once a card is open, moving to another citation is quicker.
        // (The citation itself highlights straight away, in CSS.)
        const OPEN_DELAY = 450;
        const SWITCH_DELAY = 150;
        let showTimer = 0;
        const onOver = (e: MouseEvent) => {
          const sup = (e.target as HTMLElement).closest<HTMLElement>("sup[data-type='footnote_reference']");
          if (!sup) return;
          clearTimeout(showTimer);
          clearTimeout(hideTimer);
          if (shownFor === sup && !card.hidden) return;
          showTimer = window.setTimeout(() => show(sup), card.hidden ? OPEN_DELAY : SWITCH_DELAY);
        };
        const onOut = (e: MouseEvent) => {
          const sup = (e.target as HTMLElement).closest("sup[data-type='footnote_reference']");
          if (!sup || sup.contains(e.relatedTarget as Node)) return;
          clearTimeout(showTimer);
          if (!card.contains(e.relatedTarget as Node)) hideSoon();
        };
        card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
        card.addEventListener("mouseleave", hideSoon);
        // Links open in the system browser, never inside the app window.
        card.addEventListener("click", (e) => {
          const a = (e.target as HTMLElement).closest("a");
          if (!a) return;
          e.preventDefault();
          void openExternal(a.href);
        });
        view.dom.addEventListener("mouseover", onOver);
        // Touch screens have no hover: a tap on a citation opens its card
        // at once, and a tap anywhere else closes it.
        const onTap = (e: PointerEvent) => {
          if (e.pointerType === "mouse") return;
          const sup = (e.target as HTMLElement).closest<HTMLElement>("sup[data-type='footnote_reference']");
          if (sup && view.dom.contains(sup)) {
            clearTimeout(showTimer);
            clearTimeout(hideTimer);
            show(sup);
          } else if (!card.contains(e.target as Node)) hide();
        };
        document.addEventListener("pointerup", onTap);
        view.dom.addEventListener("mouseout", onOut);
        const onScroll = () => place();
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
            document.removeEventListener("pointerup", onTap);
            view.dom.removeEventListener("mouseout", onOut);
            scroller?.removeEventListener("scroll", onScroll);
            window.removeEventListener("resize", onScroll);
            card.remove();
          },
        };
      },
    }),
);
