// The comment margin: a card beside the page for every suggestion and note,
// lined up with the text it refers to, as in Google Docs.

import { coordsAt } from "./code";
import { $prose } from "@milkdown/kit/utils";
import { farTop, placesOf } from "../culling";
import { Plugin, PluginKey, TextSelection } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { collectItems, type Item } from "./model";
import { acceptItem, rejectItem, removeNote, reviewKey, setEditingNote, setNoteText } from "./plugin";
import { scrolling } from "../ui";

const CHECK = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>`;
const CROSS = `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg>`;
const TRASH = `<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 7h15M9.5 7V4.5h5V7M6.5 7l1 13h9l1-13"/></svg>`;
const PENCIL = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20l1-4L16 5l3 3L8 19z"/></svg>`;
const BUBBLE = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"><path d="M5 5h14v10H10l-4 4v-4H5z"/></svg>`;

const key = (it: Item) => (it.kind === "note" ? `note:${it.id}` : `s:${it.from}`);
const activeAt = (items: Item[], head: number) => items.find((i) => head >= i.from && head <= i.to) ?? null;

function button(html: string, title: string, onClick: () => void, cls = "rcard-btn") {
  const b = document.createElement("button");
  b.className = cls;
  b.innerHTML = html;
  b.title = title;
  b.setAttribute("aria-label", title);
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

const quote = (s: string) => {
  const b = document.createElement("b");
  b.textContent = `“${s.length > 80 ? s.slice(0, 77) + "…" : s}”`;
  return b;
};

function suggestionCard(view: EditorView, it: Extract<Item, { kind: "suggestion" }>): HTMLElement {
  const card = document.createElement("div");
  card.className = "rcard";
  const head = document.createElement("div");
  head.className = "rcard-head";
  head.innerHTML = `<span class="rcard-avatar suggestion">${PENCIL}</span><span class="rcard-who">Suggested edit</span>`;
  head.append(
    button(CHECK, "Accept suggestion", () => acceptItem(view, it), "rcard-btn accept"),
    button(CROSS, "Reject suggestion", () => rejectItem(view, it)),
  );
  const body = document.createElement("div");
  body.className = "rcard-body";
  if (it.added && it.deleted) body.append("Replace: ", quote(it.deleted), " with ", quote(it.added));
  else if (it.added) body.append("Add: ", quote(it.added));
  else body.append("Delete: ", quote(it.deleted));
  card.append(head, body);
  return card;
}

function noteCard(view: EditorView, it: Extract<Item, { kind: "note" }>, editing: boolean): HTMLElement {
  const card = document.createElement("div");
  card.className = "rcard note-card";
  const head = document.createElement("div");
  head.className = "rcard-head";
  head.innerHTML = `<span class="rcard-avatar">${BUBBLE}</span><span class="rcard-who">Note</span>`;
  const body = document.createElement("div");
  body.className = "rcard-body";
  if (editing) {
    const area = document.createElement("textarea");
    area.className = "rcard-input";
    area.placeholder = "Add a note";
    area.value = it.text;
    area.rows = 2;
    const cancel = document.createElement("button");
    cancel.className = "rcard-cancel";
    cancel.textContent = "Cancel";
    const save = document.createElement("button");
    save.className = "rcard-save";
    save.textContent = it.text ? "Save" : "Comment";
    const hint = document.createElement("div");
    hint.className = "rcard-hint";
    hint.textContent = "Enter to save · Shift+Enter for a new line";
    const sync = () => save.classList.toggle("empty", !area.value.trim());
    sync();
    const done = () => (area.value.trim() ? setNoteText(view, it.id, area.value.trim()) : null);
    const abandon = () => (it.text ? setEditingNote(view, null) : removeNote(view, it.id));
    area.addEventListener("input", () => {
      sync();
      area.style.height = "auto";
      area.style.height = `${area.scrollHeight}px`;
    });
    area.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.shiftKey) {
        e.preventDefault();
        if (area.value.trim()) done();
      }
      if (e.key === "Escape") {
        abandon();
        view.focus();
      }
    });
    cancel.addEventListener("click", abandon);
    save.addEventListener("click", () => (area.value.trim() ? done() : area.focus()));
    const actions = document.createElement("div");
    actions.className = "rcard-actions";
    actions.append(cancel, save);
    body.append(area, hint, actions);
    requestAnimationFrame(() => area.focus());
  } else {
    head.append(
      button(PENCIL, "Edit note", () => setEditingNote(view, it.id)),
      button(TRASH, "Delete note", () => removeNote(view, it.id)),
      button(CHECK, "Resolve", () => removeNote(view, it.id), "rcard-btn accept"),
    );
    body.textContent = it.text;
  }
  card.append(head, body);
  return card;
}

const marginKey = new PluginKey("review-margin");

export const reviewMargin = $prose(
  () =>
    new Plugin({
      key: marginKey,
      props: {
        // Darker highlight on the text of the card that is active.
        decorations(state) {
          const item = activeAt(collectItems(state.doc), state.selection.head);
          return item ? DecorationSet.create(state.doc, [Decoration.inline(item.from, item.to, { class: "review-active" })]) : null;
        },
      },
      view(view) {
        const root = view.dom.closest(".milkdown") as HTMLElement | null;
        // The panel and its tab live in the editor page (below the bars), so
        // they stay put while the document scrolls.
        const host = (view.dom.closest(".editor-page") as HTMLElement | null) ?? root;
        const margin = document.createElement("div");
        margin.className = "review-margin";
        root?.append(margin);
        const tab = document.createElement("button");
        tab.className = "review-tab";
        tab.hidden = true;
        tab.addEventListener("click", () => setOpen(!open));
        host?.append(tab);
        let cards = new Map<string, { el: HTMLElement; sig: string; item: Item }>();
        let frame = 0;
        let shownEditing: string | null = null;
        let open = false;
        let lastActive: Item | null = null;

        const setOpen = (v: boolean) => {
          open = v;
          margin.classList.toggle("open", v);
          tab.classList.toggle("open", v);
          tab.setAttribute("aria-expanded", String(v));
        };

        /** No room beside the page: the cards go in a slide-out panel. The
         *  page needs its own width plus the margin (~352px); book layout
         *  never has room, its second page sits where the margin would be. */
        const drawerMode = () => {
          const d = document.documentElement.dataset;
          if (d.book === "true") return true;
          const pageWidth = d.layout === "a4-landscape" ? 1123 : d.layout === "a4" ? 794 : d.layout === "full" ? 820 : 816;
          return (root?.clientWidth ?? 0) < pageWidth + 352;
        };

        const layout = () => {
          cancelAnimationFrame(frame);
          frame = requestAnimationFrame(() => {
            if (!root || view.isDestroyed) return;
            const drawer = drawerMode();
            root.classList.toggle("has-review", cards.size > 0 && !drawer);
            const head = view.state.selection.head;
            const editing = reviewKey.getState(view.state)?.editing ?? null;
            // The note being written takes priority, so its card sits beside
            // its text with its buttons in view.
            const active =
              [...cards.values()].map((c) => c.item).find((i) => i.kind === "note" && i.id === editing) ??
              activeAt([...cards.values()].map((c) => c.item), head);
            const ordered = [...cards.values()].sort((a, b) => a.item.from - b.item.from);

            if (drawer) {
              // The panel: every card, in document order.
              if (margin.parentElement !== host) host?.append(margin);
              margin.classList.add("drawer");
              const editorRoot = host?.querySelector<HTMLElement>(".editor-root");
              // Below the formatting bar, which sits at the top of the editor.
              const bar = editorRoot?.querySelector<HTMLElement>(".milkdown-top-bar")?.offsetHeight ?? 0;
              host?.style.setProperty("--drawer-top", `${(editorRoot?.offsetTop ?? 0) + bar}px`);
              ordered.forEach((c) => {
                c.el.style.top = "";
                c.el.hidden = false;
                c.el.classList.toggle("active", c.item === active);
                margin.append(c.el);
              });
              tab.hidden = cards.size === 0;
              const notes = ordered.filter((c) => c.item.kind === "note").length;
              tab.innerHTML = `<span class="review-tab-count">${cards.size}</span><span class="review-tab-label">${notes && notes === cards.size ? "Notes" : notes ? "Review" : "Suggestions"}</span>`;
              tab.title = open ? "Hide notes and suggestions" : "Show notes and suggestions";
              if (!cards.size) setOpen(false);
              if (editing && editing !== shownEditing) setOpen(true);
              if (open && active && active !== lastActive) {
                ordered.find((c) => c.item === active)?.el.scrollIntoView({ block: "nearest", behavior: scrolling() });
              }
              lastActive = active;
              if (editing !== shownEditing) shownEditing = editing;
              return;
            }

            // Beside the page.
            if (margin.parentElement !== root) root.append(margin);
            margin.classList.remove("drawer", "open");
            tab.hidden = true;
            const rootRect = root.getBoundingClientRect();
            const page = view.dom.getBoundingClientRect();
            margin.style.left = `${page.right - rootRect.left + 20}px`;
            let floor = 0;
            // The active card sits exactly beside its text; others make room.
            // (A card whose text is in a block not drawn sits where the
            // block was last measured to be: culling.ts.)
            const places = placesOf(view);
            const want = (c: (typeof ordered)[number]) => {
              try {
                const at = Math.min(c.item.from, view.state.doc.content.size);
                return (farTop(view, at, places) ?? coordsAt(view, at).top) - rootRect.top - 6;
              } catch {
                return 0;
              }
            };
            const tops = ordered.map(want);
            const ai = active ? ordered.findIndex((c) => c.item === active) : -1;
            const placed: number[] = [];
            if (ai >= 0) {
              placed[ai] = tops[ai];
              for (let i = ai + 1, f = tops[ai] + ordered[ai].el.offsetHeight + 10; i < ordered.length; i++) {
                placed[i] = Math.max(tops[i], f);
                f = placed[i] + ordered[i].el.offsetHeight + 10;
              }
              for (let i = ai - 1, c = tops[ai] - 10; i >= 0; i--) {
                placed[i] = Math.min(tops[i], c - ordered[i].el.offsetHeight);
                c = placed[i] - 10;
              }
            } else {
              ordered.forEach((c, i) => {
                placed[i] = Math.max(tops[i], floor);
                floor = placed[i] + c.el.offsetHeight + 10;
              });
            }
            ordered.forEach((c, i) => {
              c.el.style.top = `${Math.max(0, placed[i])}px`;
              const isActive = c.item === active;
              c.el.classList.toggle("active", isActive);
              c.el.hidden = false;
            });
            if (editing && editing !== shownEditing) {
              shownEditing = editing;
              const el = ordered.find((c) => c.item.kind === "note" && c.item.id === editing)?.el;
              el?.scrollIntoView({ block: "nearest", behavior: scrolling() });
            }
            if (!editing) shownEditing = null;
          });
        };

        const render = () => {
          const items = collectItems(view.state.doc);
          const editing = reviewKey.getState(view.state)?.editing ?? null;
          const next = new Map<string, { el: HTMLElement; sig: string; item: Item }>();
          for (const it of items) {
            const k = key(it);
            const isEditing = it.kind === "note" && it.id === editing;
            const sig = JSON.stringify([it.kind === "note" ? [it.text, isEditing] : [it.added, it.deleted, it.from]]);
            const old = cards.get(k);
            if (old && old.sig === sig) {
              old.item = it;
              next.set(k, old);
              continue;
            }
            const el = it.kind === "note" ? noteCard(view, it, isEditing) : suggestionCard(view, it);
            el.addEventListener("mousedown", (e) => {
              if ((e.target as HTMLElement).closest("button, textarea")) return;
              e.preventDefault();
              const cur = next.get(k)?.item ?? it;
              view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, cur.from)).scrollIntoView());
              view.focus();
            });
            if (old) old.el.replaceWith(el);
            else margin.append(el);
            next.set(k, { el, sig, item: it });
          }
          for (const [k, c] of cards) if (!next.has(k)) c.el.remove();
          cards = next;
          layout();
        };

        const ro = new ResizeObserver(layout);
        if (root) ro.observe(root);
        // A layout change (book, landscape) changes whether there's room.
        const onSettings = () => layout();
        window.addEventListener("simplesaurus:settings", onSettings);
        render();
        return {
          update(v, prev) {
            if (v.state.doc !== prev.doc || reviewKey.getState(v.state) !== reviewKey.getState(prev)) render();
            else if (!v.state.selection.eq(prev.selection)) layout();
          },
          destroy() {
            ro.disconnect();
            window.removeEventListener("simplesaurus:settings", onSettings);
            cancelAnimationFrame(frame);
            margin.remove();
            tab.remove();
            root?.classList.remove("has-review");
          },
        };
      },
    }),
);
