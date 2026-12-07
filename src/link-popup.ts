// Simplesaurus's additions to Milkdown's link popup (the bar that appears over a
// link with copy / edit / remove):
//
//  - it waits until the mouse rests on a link, like citation cards, so
//    sweeping across a page doesn't flash popups;
//  - Edit opens Simplesaurus's own editor with the link's text *and* address, so
//    the text can differ from the URL;
//  - an Archive button saves a public copy on the Internet Archive and
//    remembers it in the document's hidden archive block (archive-store.ts);
//  - links in the popup open in the system browser, not the app window.
//
// Milkdown owns the popup and only patches its own elements, so Simplesaurus's
// button survives in its row and is refreshed on every hover.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model";
import { invoke } from "@tauri-apps/api/core";
import { openExternal } from "./cite-preview";
import { archivedCopy, setArchive } from "./archive-store";
import { confirmArchive } from "./archive-confirm";
import { toast } from "./ui";
import { goToHeading } from "./headings-plugin";
import { followDocLink, isDocHref } from "./doc-links";

const ICON = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="4.5" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4"/></svg>`;
const OPEN_DELAY = 450;
const SWITCH_DELAY = 150;


export interface LinkRange { from: number; to: number; mark: Mark; text: string }

/** The whole link around `pos`: its extent, mark and text. */
export function linkRange(doc: PMNode, pos: number): LinkRange | null {
  const $pos = doc.resolve(Math.min(Math.max(pos, 0), doc.content.size));
  const parent = $pos.parent;
  if (!parent.isTextblock) return null;
  const start = $pos.start();
  const kids: { node: PMNode; from: number }[] = [];
  parent.forEach((node, off) => kids.push({ node, from: start + off }));
  const isLink = (n: PMNode) => n.marks.find((m) => m.type.name === "link");
  let i = kids.findIndex((k) => pos >= k.from && pos < k.from + k.node.nodeSize && isLink(k.node));
  if (i < 0) i = kids.findIndex((k) => pos === k.from + k.node.nodeSize && isLink(k.node));
  if (i < 0) return null;
  const mark = isLink(kids[i].node)!;
  let a = i;
  let b = i;
  while (a > 0 && kids[a - 1].node.marks.some((m) => m.eq(mark))) a--;
  while (b + 1 < kids.length && kids[b + 1].node.marks.some((m) => m.eq(mark))) b++;
  const from = kids[a].from;
  const to = kids[b].from + kids[b].node.nodeSize;
  return { from, to, mark, text: doc.textBetween(from, to) };
}

/** Change a link's text and/or address, keeping its other formatting. */
export function updateLink(view: EditorView, range: LinkRange, text: string, href: string) {
  const { schema } = view.state;
  const link = schema.marks.link.create({ ...range.mark.attrs, href });
  let tr = view.state.tr;
  if (text === range.text) {
    tr = tr.removeMark(range.from, range.to, range.mark).addMark(range.from, range.to, link);
  } else {
    const first = view.state.doc.nodeAt(range.from);
    const marks = (first?.marks ?? []).filter((m) => m.type.name !== "link");
    tr = tr.replaceWith(range.from, range.to, schema.text(text || href, link.addToSet(marks)));
  }
  view.dispatch(tr);
}

export function removeLink(view: EditorView, range: LinkRange) {
  view.dispatch(view.state.tr.removeMark(range.from, range.to, range.mark));
}

/** The text + address editor. */
/** Closes the open link editor (with its clean-up), if one is open. */
let closeLinkEditor = () => {};

function openLinkEditor(view: EditorView, range: LinkRange, anchor: DOMRect) {
  closeLinkEditor();
  const box = document.createElement("div");
  box.className = "cite-card link-editor";
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "Edit link");
  const field = (label: string, value: string, placeholder: string) => {
    const l = document.createElement("label");
    l.className = "link-field";
    const s = document.createElement("span");
    s.textContent = label;
    const i = document.createElement("input");
    i.value = value;
    i.placeholder = placeholder;
    l.append(s, i);
    box.append(l);
    return i;
  };
  const text = field("Text", range.text, "What the reader sees");
  const href = field("Link", range.mark.attrs.href, "https://…");
  const actions = document.createElement("div");
  actions.className = "link-editor-actions";
  const btn = (label: string, cls: string, run: () => void) => {
    const b = document.createElement("button");
    b.textContent = label;
    b.className = cls;
    b.addEventListener("click", run);
    actions.append(b);
    return b;
  };
  const close = () => {
    box.remove();
    document.removeEventListener("mousedown", outside, true);
    closeLinkEditor = () => {};
    if (!view.isDestroyed) view.focus();
  };
  closeLinkEditor = close;
  const save = () => {
    const url = href.value.trim();
    if (!url) return href.focus();
    // Look the link up again: the document may have changed meanwhile.
    const current = linkRange(view.state.doc, range.from) ?? range;
    updateLink(view, current, text.value.trim(), url);
    close();
  };
  btn("Remove link", "link-editor-remove", () => {
    removeLink(view, linkRange(view.state.doc, range.from) ?? range);
    close();
  });
  btn("Cancel", "link-editor-cancel", close);
  btn("Save", "link-editor-save", save);
  box.append(actions);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      save();
    } else if (e.key === "Escape") close();
  });
  const outside = (e: MouseEvent) => {
    if (!box.contains(e.target as Node)) close();
  };
  document.addEventListener("mousedown", outside, true);
  document.body.append(box);
  const h = box.offsetHeight;
  box.style.top = `${anchor.bottom + 6 + h > window.innerHeight - 8 ? anchor.top - h - 6 : anchor.bottom + 6}px`;
  box.style.left = `${Math.max(8, Math.min(anchor.left - 16, window.innerWidth - box.offsetWidth - 8))}px`;
  text.focus();
  text.select();
}

export const linkPopup = $prose(
  () =>
    new Plugin({
      key: new PluginKey("link-popup"),
      view(view) {
        // The link under the mouse: Milkdown's popup shows for this one.
        let hovered: { el: HTMLElement; pos: number; href: string } | null = null;
        let readyFor: HTMLElement | null = null;
        let lastReady = 0;
        let timer = 0;

        const popups = () => document.querySelectorAll<HTMLElement>(".milkdown-link-preview");
        const setReady = (on: boolean) => popups().forEach((p) => p.classList.toggle("simplesaurus-ready", on));

        const onOver = (e: MouseEvent) => {
          const a = (e.target as HTMLElement).closest("a");
          if (!a || !view.dom.contains(a)) return;
          try {
            hovered = { el: a, pos: view.posAtDOM(a, 0), href: a.getAttribute("href") ?? "" };
          } catch {
            hovered = null;
          }
          popups().forEach(enhance);
          if (readyFor === a) return;
          clearTimeout(timer);
          // Hidden until the pointer rests here; quicker when moving
          // straight from one open popup to the next link.
          const quick = Date.now() - lastReady < 400;
          setReady(false);
          readyFor = null;
          timer = window.setTimeout(() => {
            readyFor = a;
            setReady(true);
          }, quick ? SWITCH_DELAY : OPEN_DELAY);
        };
        const onOut = (e: MouseEvent) => {
          const a = (e.target as HTMLElement).closest("a");
          if (!a || a.contains(e.relatedTarget as Node)) return;
          const into = e.relatedTarget as HTMLElement | null;
          if (into?.closest(".milkdown-link-preview")) return;
          clearTimeout(timer);
          if (readyFor) lastReady = Date.now();
          readyFor = null;
        };

        const hrefOf = (popup: HTMLElement) => popup.querySelector(".link-display")?.textContent?.trim() || hovered?.href || "";

        const enhance = (popup: HTMLElement) => {
          let b = popup.querySelector<HTMLButtonElement>(".link-archive-button");
          if (!b) {
            b = document.createElement("button");
            b.className = "link-archive-button";
            b.addEventListener("mousedown", (e) => e.preventDefault());
            b.addEventListener("click", async (e) => {
              e.preventDefault();
              e.stopPropagation();
              const href = hrefOf(popup);
              const copy = archivedCopy(view.state.doc, href);
              if (copy) return void openExternal(copy);
              if (!/^https?:\/\//.test(href)) return toast("Only web links can be archived");
              if (href.includes("web.archive.org")) return toast("That is already an archived copy");
              let answer: { consent: boolean } | null;
              try {
                toast("Checking the link…");
                answer = await confirmArchive(href);
              } catch (err) {
                return toast(String(err));
              }
              if (!answer) return;
              toast("Archiving… this can take a minute");
              try {
                const res = await invoke<{ url: string; fresh: boolean }>("archive_url", { url: href, consent: answer.consent });
                if (view.isDestroyed) return;
                setArchive(view, href, res.url);
                toast(res.fresh ? "Archived" : "Added the latest archived copy");
              } catch (err) {
                toast(String(err).replace(/^Error:\s*/, ""));
              }
            });
            // Inside the popup's own row (which draws its box), before Edit.
            const row = popup.querySelector(".link-preview");
            const edit = row?.querySelector(".link-edit-button");
            if (row && edit) row.insertBefore(b, edit);
            else popup.append(b);

            // Capture phase, so these run before Milkdown's own handlers.
            popup.addEventListener(
              "click",
              (e) => {
                const target = e.target as HTMLElement;
                if (target.closest(".link-edit-button")) {
                  // Simplesaurus's editor: text and address.
                  e.preventDefault();
                  e.stopPropagation();
                  const range = hovered ? linkRange(view.state.doc, hovered.pos) : null;
                  if (!range || !hovered) return;
                  const rect = hovered.el.getBoundingClientRect();
                  popup.classList.remove("simplesaurus-ready");
                  openLinkEditor(view, range, rect);
                  return;
                }
                const a = target.closest("a");
                if (a) {
                  e.preventDefault();
                  e.stopPropagation();
                  // A link to a heading of this document goes to it.
                  const to = a.getAttribute("href") || hovered?.href || "";
                  if (to.startsWith("#")) {
                    if (!goToHeading(view, to)) toast("No heading in this document has that name");
                  } else if (isDocHref(to)) followDocLink(to, false);
                  else void openExternal(a.href);
                }
              },
              true,
            );
            const ed = popup.querySelector(".link-edit-button");
            if (ed) ed.setAttribute("title", "Edit link text and address");
          }
          // The popup is reused for every link: refresh the button each time.
          requestAnimationFrame(() => {
            const archived = archivedCopy(view.state.doc, hrefOf(popup));
            b!.classList.toggle("archived", !!archived);
            b!.innerHTML = ICON;
            b!.title = archived ? `Open archived copy (${archived})` : "Archive: save a public copy on the Internet Archive";
            b!.setAttribute("aria-label", archived ? "Open archived copy" : "Archive this link");
          });
        };

        view.dom.addEventListener("mouseover", onOver);
        view.dom.addEventListener("mouseout", onOut);
        return {
          destroy() {
            clearTimeout(timer);
            view.dom.removeEventListener("mouseover", onOver);
            view.dom.removeEventListener("mouseout", onOut);
            closeLinkEditor();
          },
        };
      },
    }),
);
