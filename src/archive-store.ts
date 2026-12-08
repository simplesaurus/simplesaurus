// Archived copies of links (format/archive.ts): archiving a link replaces
// its address with the Internet Archive's copy, which names the original
// inside it. Here, in the editor: a small archive icon after each archived
// link, an "Archived links" list at the end with the current page and the
// copy, and the copy put back to the current page ("forget").

import { monthName } from "./citestyle";
import { isArchived, originalOf } from "./format/archive";
import { markInternal } from "./meta-blocks";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Mark, Node as PMNode } from "@milkdown/kit/prose/model";
import { widget } from "./a11y/widgets";

const WAYBACK = /https?:\/\/web\.archive\.org\/web\/\S+/;

const cache = new WeakMap<PMNode, { map: Map<string, string>; pos: number | null }>();

/** The links in a document going to an archived copy: original -> copy
 *  (a figure's image is its own copy, not a link, and isn't one). `pos`:
 *  where the "Archived links" list goes (the end), if there are any. */
export function readArchive(doc: PMNode): { map: Map<string, string>; pos: number | null } {
  let hit = cache.get(doc);
  if (!hit) {
    const map = new Map<string, string>();
    doc.descendants((n) => {
      const href = n.marks.find((m) => m.type.name === "link")?.attrs.href as string | undefined;
      if (href && isArchived(href)) map.set(originalOf(href), href);
      return true;
    });
    hit = { map, pos: map.size ? doc.content.size : null };
    cache.set(doc, hit);
  }
  return hit;
}

/** `url`'s archived copy in this document: itself when it is one. */
export function archivedCopy(doc: PMNode, url: string): string | null {
  if (isArchived(url)) return url;
  return readArchive(doc).map.get(url) ?? null;
}

/** In `tr`, every link to `from` made a link to `to`; where the link's
 *  text is the address itself (an entry's <url>), the text too. */
export function relink(tr: Transaction, from: string, to: string): Transaction {
  const hits: { pos: number; size: number; text: string | null; mark: Mark }[] = [];
  tr.doc.descendants((n, pos) => {
    if (!n.isText) return true;
    const mark = n.marks.find((m) => m.type.name === "link" && m.attrs.href === from);
    if (mark) hits.push({ pos, size: n.nodeSize, text: n.text === from ? to : null, mark });
    return true;
  });
  const type = tr.doc.type.schema.marks.link;
  for (const h of hits.reverse()) {
    const next = type.create({ ...h.mark.attrs, href: to });
    if (h.text !== null) {
      const node = tr.doc.nodeAt(h.pos)!;
      tr.replaceWith(h.pos, h.pos + h.size, tr.doc.type.schema.text(h.text, next.addToSet(h.mark.removeFromSet(node.marks))));
    } else tr.removeMark(h.pos, h.pos + h.size, h.mark).addMark(h.pos, h.pos + h.size, next);
  }
  return tr;
}

/** Links to `url` go to its archived copy `copy` from now on. */
export function setArchive(view: EditorView, url: string, copy: string) {
  // The app's own change: Suggesting mode leaves it alone.
  view.dispatch(markInternal(relink(view.state.tr, url, copy)));
}

/** Links to `url`'s archived copy go to the current page again. */
export function removeArchive(view: EditorView, url: string) {
  const copy = readArchive(view.state.doc).map.get(url);
  if (copy) view.dispatch(markInternal(relink(view.state.tr, copy, url)));
}

/** "web.archive.org/web/20261116044838/…" -> "16 Nov 2026" */
export function archiveDate(copy: string): string | null {
  const m = /\/web\/(\d{4})(\d{2})(\d{2})/.exec(copy);
  return m ? `${Number(m[3])} ${monthName(Number(m[2]) - 1)} ${m[1]}` : null;
}

/** "https://www.example.com/a/b/" -> "example.com/a/b" */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\/(www\.)?/i, "").replace(/\/$/, "");
}

/** The "Archived links" list shown in the editor, styled like References. */
function archiveSection(view: EditorView, map: Map<string, string>, open: (url: string) => void): HTMLElement {
  const box = document.createElement("div");
  box.className = "archive-section";
  box.contentEditable = "false";
  const head = document.createElement("div");
  head.className = "archive-head";
  head.textContent = "Archived links";
  box.append(head);
  for (const [orig, copy] of map) {
    const row = document.createElement("div");
    row.className = "archive-row";
    const a = document.createElement("a");
    a.href = orig;
    a.textContent = shortUrl(orig);
    a.title = orig;
    const sep = document.createElement("span");
    sep.className = "archive-sep";
    sep.textContent = "·";
    const c = document.createElement("a");
    c.href = copy;
    c.className = "archive-copy";
    c.textContent = archiveDate(copy) ? `archived ${archiveDate(copy)}` : "archived copy";
    c.title = copy;
    const rm = document.createElement("button");
    rm.className = "archive-remove";
    rm.title = "Link to the current page again, not the archived copy";
    rm.setAttribute("aria-label", "Link to the current page again");
    rm.textContent = "✕";
    rm.addEventListener("mousedown", (e) => e.preventDefault());
    rm.addEventListener("click", () => removeArchive(view, orig));
    for (const link of [a, c]) {
      link.addEventListener("mousedown", (e) => e.preventDefault());
      link.addEventListener("click", (e) => {
        e.preventDefault();
        open(link.href);
      });
    }
    row.append(a, sep, c, rm);
    box.append(row);
  }
  return box;
}


// --------------------------------------------- tidy up the earlier format

/** Simplesaurus briefly wrote archived copies into the document itself: "Archived
 *  at <copy>" after bibliography entries, and an "Archived links" section.
 *  Move those into the hidden block. Returns null if there were none. */
export function migrateVisibleArchives(state: EditorState): Transaction | null {
  const doc = state.doc;
  const found: { url: string; copy: string }[] = [];
  const removals: [number, number][] = [];

  // 1. "… Archived at <copy>" at the end of a bibliography entry.
  doc.descendants((node, pos) => {
    if (node.type.name !== "footnote_definition") return true;
    node.descendants((n, p) => {
      if (!n.isTextblock) return true;
      const start = pos + 1 + p + 1;
      const text = n.textContent;
      const m = /\.?\s*Archived at\s+(https?:\/\/web\.archive\.org\/web\/\S+?)\s*$/.exec(text);
      if (m) {
        const original = /\/web\/\d+[a-z_]*\/(.+)$/.exec(m[1])?.[1];
        if (original) found.push({ url: original, copy: m[1] });
        removals.push([start + m.index, start + text.length]);
      }
      return false;
    });
    return false;
  });

  // 2. An "Archived links" heading and the list Simplesaurus wrote under it.
  doc.forEach((node, off, i) => {
    if (node.type.name !== "heading" || node.textContent.trim().toLowerCase() !== "archived links") return;
    const list = doc.maybeChild(i + 1);
    if (list?.type.name !== "bullet_list") return;
    let ours = true;
    list.forEach((item) => {
      let href: string | null = null;
      let copy: string | null = null;
      item.descendants((n) => {
        const link = n.marks.find((mk) => mk.type.name === "link");
        if (link && WAYBACK.test(link.attrs.href)) copy = link.attrs.href;
        else if (link && !href) href = link.attrs.href;
        return true;
      });
      if (href && copy) found.push({ url: href, copy });
      else ours = false;
    });
    if (ours) removals.push([off, off + node.nodeSize + list.nodeSize]);
  });

  if (found.length === 0) return null;
  let tr = state.tr;
  for (const [from, to] of removals.sort((a, b) => b[0] - a[0])) tr.delete(from, to);
  for (const f of found) tr = relink(tr, f.url, f.copy);
  return tr.setMeta("addToHistory", false);
}

// ------------------------------------------------------------------ plugin

const ARCHIVE_ICON = `<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4" width="17" height="4.5" rx="1"/><path d="M5 8.5V19a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8.5M10 12.5h4"/></svg>`;

export function archivePlugin(open: (url: string) => void) {
  return $prose(
    () =>
      new Plugin({
        key: new PluginKey("archive-store"),
        props: {
          decorations(state) {
            const { map, pos } = readArchive(state.doc);
            const decos: Decoration[] = [];
            if (pos !== null && map.size) {
              const key = `archive-section-${[...map].flat().join("|")}`;
              decos.push(widget("archive-section", pos, (view) => archiveSection(view, map, open), { side: -1, key, ignoreSelection: true }));
            }
            if (map.size) {
              // One icon after each archived link (a link may span several text nodes).
              state.doc.descendants((node, p) => {
                if (!node.isTextblock) return true;
                let end = -1;
                let href: string | null = null;
                const close = () => {
                  const copy = href && isArchived(href) ? href : undefined;
                  if (copy && end >= 0) {
                    decos.push(
                      widget("archived-mark", end, () => {
                        const b = document.createElement("button");
                        b.className = "archived-mark";
                        b.contentEditable = "false";
                        b.title = `Archived copy: ${copy}`;
                        b.setAttribute("aria-label", "Open archived copy");
                        b.innerHTML = ARCHIVE_ICON;
                        b.addEventListener("mousedown", (e) => e.preventDefault());
                        b.addEventListener("click", () => open(copy));
                        return b;
                      }, { side: 1, key: `arch-${copy}`, ignoreSelection: true }),
                    );
                  }
                  href = null;
                  end = -1;
                };
                node.forEach((c, off) => {
                  const link = c.marks.find((m) => m.type.name === "link")?.attrs.href ?? null;
                  if (link !== href) close();
                  href = link;
                  if (link) end = p + 1 + off + c.nodeSize;
                });
                close();
                return false;
              });
            }
            return DecorationSet.create(state.doc, decos);
          },
        },
        view(view) {
          queueMicrotask(() => {
            if (view.isDestroyed) return;
            const tr = migrateVisibleArchives(view.state);
            if (tr) view.dispatch(tr);
          });
          return {};
        },
      }),
  );
}
