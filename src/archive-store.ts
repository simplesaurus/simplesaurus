// Archived copies of links, kept out of the way.
//
// In the file: one hidden block at the very end (moved there on save, like
// diagram sources), invisible in other viewers:
//
//   <!-- simplesaurus:archive
//   https://valkey.io/docs https://web.archive.org/web/20261116…/https://valkey.io/docs
//   -->
//
// In the editor: a small archive icon after each archived link, which opens
// the archived copy. Exports leave the block out.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";

const BLOCK = /^<!--\s*simplesaurus:archive\n([\s\S]*?)\n?-->\s*$/;
const WAYBACK = /https?:\/\/web\.archive\.org\/web\/\S+/;

function blockOf(node: PMNode): string | null {
  if (node.type.name !== "paragraph" || node.childCount !== 1) return null;
  const c = node.firstChild!;
  if (c.type.name !== "html") return null;
  return BLOCK.exec(c.attrs.value)?.[1] ?? null;
}

const cache = new WeakMap<PMNode, { map: Map<string, string>; pos: number | null }>();

/** original URL -> archived copy, and where the block is (if any). */
export function readArchive(doc: PMNode): { map: Map<string, string>; pos: number | null } {
  const hit = cache.get(doc);
  if (hit) return hit;
  const map = new Map<string, string>();
  let pos: number | null = null;
  doc.forEach((n, off) => {
    const body = blockOf(n);
    if (body === null) return;
    pos = off;
    for (const line of body.split("\n")) {
      const [orig, copy] = line.trim().split(/\s+/);
      if (orig && copy) map.set(orig, copy);
    }
  });
  const r = { map, pos };
  cache.set(doc, r);
  return r;
}

function writeBlock(map: Map<string, string>): string {
  return `<!-- simplesaurus:archive\n${[...map].map(([o, c]) => `${o} ${c}`).join("\n")}\n-->`;
}

/** Record (or replace) the archived copy of `url`, in `tr`. */
export function putArchive(tr: Transaction, state: EditorState, url: string, copy: string): Transaction {
  const { map, pos } = readArchive(tr.doc);
  const next = new Map(map).set(url, copy);
  const { schema } = state;
  const node = schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: writeBlock(next) }));
  if (pos === null) return tr.insert(tr.doc.content.size, node);
  return tr.replaceWith(pos, pos + tr.doc.child(childIndexAt(tr.doc, pos)).nodeSize, node);
}

function childIndexAt(doc: PMNode, pos: number): number {
  let found = 0;
  doc.forEach((_n, off, idx) => {
    if (off === pos) found = idx;
  });
  return found;
}

export function setArchive(view: EditorView, url: string, copy: string) {
  view.dispatch(putArchive(view.state.tr, view.state, url, copy));
}

export function removeArchive(view: EditorView, url: string) {
  const { map, pos } = readArchive(view.state.doc);
  if (pos === null || !map.has(url)) return;
  const next = new Map(map);
  next.delete(url);
  const node = view.state.doc.nodeAt(pos)!;
  const { schema } = view.state;
  const tr = next.size
    ? view.state.tr.replaceWith(pos, pos + node.nodeSize, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: writeBlock(next) })))
    : view.state.tr.delete(pos, pos + node.nodeSize);
  view.dispatch(tr);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "web.archive.org/web/20261116044838/…" -> "16 Nov 2026" */
export function archiveDate(copy: string): string | null {
  const m = /\/web\/(\d{4})(\d{2})(\d{2})/.exec(copy);
  return m ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : null;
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
    rm.title = "Forget this archived copy";
    rm.setAttribute("aria-label", "Forget this archived copy");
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

export const archivedCopy = (doc: PMNode, url: string) => readArchive(doc).map.get(url) ?? null;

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
  for (const f of found) tr = putArchive(tr, state, f.url, f.copy);
  return tr.setMeta("addToHistory", false).setMeta("review-internal", true);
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
            if (pos !== null) {
              decos.push(Decoration.node(pos, pos + state.doc.nodeAt(pos)!.nodeSize, { class: "simplesaurus-meta" }));
              if (map.size) {
                const key = `archive-section-${[...map].flat().join("|")}`;
                decos.push(Decoration.widget(pos, (view) => archiveSection(view, map, open), { side: -1, key, ignoreSelection: true }));
              }
            }
            if (map.size) {
              // One icon after each archived link (a link may span several text nodes).
              state.doc.descendants((node, p) => {
                if (!node.isTextblock) return true;
                let end = -1;
                let href: string | null = null;
                const close = () => {
                  const copy = href ? map.get(href) : undefined;
                  if (copy && end >= 0) {
                    decos.push(
                      Decoration.widget(end, () => {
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
