// Web addresses typed or pasted as plain text are underlined; resting the
// mouse on one offers to turn it into a real link (keeping the address, or
// using the page's title), or to convert every such address at once.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { invoke } from "@tauri-apps/api/core";
import { settings } from "./settings";
import { toast } from "./ui";
import { descend, perBlock } from "./per-block";

export interface BareLink { from: number; to: number; url: string; href: string }

// http(s)://… or www.…, not ending in punctuation that usually closes a sentence.
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>()[\]{}"']+[^\s<>()[\]{}"'.,;:!?]/gi;

/** Plain-text web addresses: not already links, not in code. */
export const findBareLinks: (doc: PMNode) => BareLink[] = perBlock<BareLink>(
  (top, at, out) =>
    descend(top, at, (node, pos) => {
      if (node.type.spec.code) return false;
      if (!node.isTextblock) return true;
      // Runs of plain text (no link or code mark), joined across adjacent nodes.
      let runStart = -1;
      let runText = "";
      const flush = () => {
        if (runStart < 0) return;
        for (const m of runText.matchAll(URL_RE)) {
          const url = m[0];
          out.push({ from: runStart + m.index!, to: runStart + m.index! + url.length, url, href: /^www\./i.test(url) ? `https://${url}` : url });
        }
        runStart = -1;
        runText = "";
      };
      node.forEach((child, offset) => {
        const plain = child.isText && !child.marks.some((mk) => mk.type.name === "link" || mk.type.name === "inlineCode");
        if (!plain) return flush();
        if (runStart < 0) runStart = pos + 1 + offset;
        runText += child.text;
      });
      flush();
      return false;
    }),
  (l, by) => ({ ...l, from: l.from + by, to: l.to + by }),
);

export function makeLink(view: EditorView, link: BareLink, title?: string) {
  const { schema } = view.state;
  const mark = schema.marks.link.create({ href: link.href });
  const tr = title
    ? view.state.tr.replaceWith(link.from, link.to, schema.text(title, [mark]))
    : view.state.tr.addMark(link.from, link.to, mark);
  view.dispatch(tr);
}

export function makeAllLinks(view: EditorView) {
  const mark = (href: string) => view.state.schema.marks.link.create({ href });
  const tr = view.state.tr;
  for (const l of findBareLinks(view.state.doc)) tr.addMark(l.from, l.to, mark(l.href));
  view.dispatch(tr);
}


const drawn = new WeakMap<PMNode, DecorationSet | null>();

export const bareLinks = $prose(
  () =>
    new Plugin({
      key: new PluginKey("bare-links"),
      props: {
        decorations(state) {
          let set = drawn.get(state.doc);
          if (set === undefined) {
            const links = findBareLinks(state.doc);
            set = links.length ? DecorationSet.create(state.doc, links.map((l) => Decoration.inline(l.from, l.to, { class: "bare-link" }))) : null;
            drawn.set(state.doc, set);
          }
          return set;
        },
      },
      view(view) {
        const card = document.createElement("div");
        card.className = "cite-card link-card";
        card.hidden = true;
        card.setAttribute("role", "dialog");
        document.body.append(card);
        let showTimer = 0;
        let hideTimer = 0;
        let current: HTMLElement | null = null;

        const hide = () => {
          card.hidden = true;
          current = null;
        };
        const hideSoon = () => {
          clearTimeout(hideTimer);
          hideTimer = window.setTimeout(hide, 220);
        };
        const linkAt = (span: HTMLElement) => {
          try {
            const p = view.posAtDOM(span, 0);
            return findBareLinks(view.state.doc).find((l) => p >= l.from && p <= l.to) ?? null;
          } catch {
            return null;
          }
        };

        const show = (span: HTMLElement) => {
          const link = linkAt(span);
          if (!link) return;
          current = span;
          const all = findBareLinks(view.state.doc).length;
          const url = document.createElement("div");
          url.className = "link-card-url";
          url.textContent = link.url;
          const hint = document.createElement("div");
          hint.className = "link-card-hint";
          hint.textContent = "This address is plain text, not a link.";
          const actions = document.createElement("div");
          actions.className = "cite-card-actions";
          const btn = (label: string, title: string, run: () => void | Promise<void>) => {
            const b = document.createElement("button");
            b.className = "cite-card-go";
            b.textContent = label;
            b.title = title;
            b.addEventListener("mousedown", (e) => e.preventDefault());
            b.addEventListener("click", () => void run());
            actions.append(b);
            return b;
          };
          btn("Make link", "Keep the address as written and make it clickable", () => {
            hide();
            makeLink(view, link);
          });
          const titled = btn("Use page title", "Replace the address with a link labelled with the page's title", async () => {
            titled.disabled = true;
            titled.textContent = "Looking up…";
            try {
              const c = await invoke<{ title?: string }>("cite_url", { url: link.href, useCitoid: settings.useCitoid });
              // Positions may have moved while waiting: find the address again.
              const again = findBareLinks(view.state.doc).find((l) => l.url === link.url);
              if (!again) return hide();
              hide();
              if (c.title) makeLink(view, again, c.title);
              else {
                makeLink(view, again);
                toast("No title found for that page, so the address was kept");
              }
            } catch {
              hide();
              toast("Couldn't reach that page");
            }
          });
          if (all > 1) btn(`Make all ${all} links`, "Convert every plain-text address in this document", () => {
            hide();
            makeAllLinks(view);
          });
          card.replaceChildren(url, hint, actions);
          card.hidden = false;
          const r = span.getBoundingClientRect();
          const h = card.offsetHeight;
          card.style.top = `${r.bottom + 6 + h > window.innerHeight - 8 ? r.top - h - 6 : r.bottom + 6}px`;
          card.style.left = `${Math.max(8, Math.min(r.left - 16, window.innerWidth - card.offsetWidth - 8))}px`;
        };

        // Same rhythm as citation cards: open after a rest, not in passing.
        const onOver = (e: MouseEvent) => {
          const span = (e.target as HTMLElement).closest<HTMLElement>(".bare-link");
          if (!span) return;
          clearTimeout(showTimer);
          clearTimeout(hideTimer);
          if (current === span && !card.hidden) return;
          showTimer = window.setTimeout(() => show(span), card.hidden ? 450 : 150);
        };
        const onOut = (e: MouseEvent) => {
          const span = (e.target as HTMLElement).closest(".bare-link");
          if (!span || span.contains(e.relatedTarget as Node)) return;
          clearTimeout(showTimer);
          if (!card.contains(e.relatedTarget as Node)) hideSoon();
        };
        card.addEventListener("mouseenter", () => clearTimeout(hideTimer));
        card.addEventListener("mouseleave", hideSoon);
        view.dom.addEventListener("mouseover", onOver);
        view.dom.addEventListener("mouseout", onOut);
        return {
          update(v, prev) {
            if (v.state.doc !== prev.doc && current && !document.contains(current)) hide();
          },
          destroy() {
            clearTimeout(showTimer);
            clearTimeout(hideTimer);
            view.dom.removeEventListener("mouseover", onOver);
            view.dom.removeEventListener("mouseout", onOut);
            card.remove();
          },
        };
      },
    }),
);
