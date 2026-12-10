// Links from one document to another, followed with a press: a wikilink
// "[[Name]]" (plain text in the editor, drawn here as a link) and a
// Markdown link to a .md file (link-popup.ts hands those over). Which
// document a link finds is the backend's rule (links.rs `find`), the one
// links are kept working by when documents move. Typing "[[" offers the
// library's documents by title, and writes the link by file name with the
// title as what it shows, so it still finds the document after a new title.

import { hoverDocLinks, type LinkPreview } from "./doc-link-preview";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { invoke } from "@tauri-apps/api/core";
import { descend, perBlock } from "./per-block";
import { suggest, type SuggestItem } from "./suggest";

/** A wikilink in the editor's text: `link` is what is between its brackets. */
export interface DocLink { from: number; to: number; link: string }

/** A document that can be linked to. */
export interface LinkTarget { id: string; title: string; modified?: number | undefined }

const WIKILINK = /(!?)\[\[([^[\]\n]+)\]\]/g;
/** Double brackets that are a placeholder for a number, not a link
 *  (figures.ts, numbered.ts, headings.ts). */
const PLACEHOLDER = /^(?:fig|tbl|eq|thm|sec):/;
/** An embed of a file that isn't a document ("![[chart.png]]"). */
const otherFile = (link: string) => /\.[a-z0-9]{1,5}$/i.test(link.split(/[|#]/)[0]!.trim()) && !/\.md$/i.test(link.split(/[|#]/)[0]!.trim());

/** The wikilinks in `text` that name a document, as [start, end, link]. */
export function wikilinksIn(text: string): [number, number, string][] {
  const out: [number, number, string][] = [];
  if (!text.includes("[[")) return out;
  for (const m of text.matchAll(WIKILINK)) {
    const link = m[2]!;
    if (PLACEHOLDER.test(link) || (m[1] && otherFile(link))) continue;
    out.push([m.index, m.index + m[0].length, link]);
  }
  return out;
}

/** A picture embedded the way Obsidian writes it ("![[chart.png]]",
 *  "![[chart.png|300]]" for its width), as [start, end, link]: drawn as
 *  the picture by embeds.ts. */
export function embedsIn(text: string): [number, number, string][] {
  const out: [number, number, string][] = [];
  if (!text.includes("![[")) return out;
  for (const m of text.matchAll(WIKILINK)) if (m[1] && !PLACEHOLDER.test(m[2]!) && otherFile(m[2]!)) out.push([m.index, m.index + m[0].length, m[2]!]);
  return out;
}

/** What `find` finds in the document's plain text: not in code, not inside a link. */
export const inPlainText = (find: (text: string) => [number, number, string][]): ((doc: PMNode) => DocLink[]) => perBlock<DocLink>(
  (top, at, out) =>
    descend(top, at, (node, pos) => {
      if (node.type.spec.code) return false;
      if (!node.isTextblock) return true;
      let start = -1;
      let text = "";
      const flush = () => {
        if (start >= 0) for (const [a, b, link] of find(text)) out.push({ from: start + a, to: start + b, link });
        start = -1;
        text = "";
      };
      node.forEach((child, offset) => {
        const plain = child.isText && !child.marks.some((mk) => mk.type.name === "link" || mk.type.name === "inlineCode");
        if (!plain) return flush();
        if (start < 0) start = pos + 1 + offset;
        text += child.text;
      });
      flush();
      return false;
    }),
  (l, by) => ({ ...l, from: l.from + by, to: l.to + by }),
);

/** Wikilinks in the document's plain text. */
export const findDocLinks = inPlainText(wikilinksIn);

/** Whether a Markdown link's destination is a document of the library
 *  (a path to a .md file) and not a web address or a heading. */
export const isDocHref = (href: string): boolean => !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("/") && /\.md(?:#.*)?$/i.test(href.replace(/^<|>$/g, ""));

/** What a link shows a reader: its alias, else its name. */
export const shownAs = (link: string): string => (link.includes("|") ? link.slice(link.indexOf("|") + 1) : link).trim();

type Follow = (link: string, wiki: boolean) => void;
let preview: (link: string, wiki: boolean) => Promise<LinkPreview | null> = async () => null;
export const setLinkPreview = (f: typeof preview) => { preview = f; };
let follow: Follow = () => {};
/** Who opens what a link finds (app.ts: it knows the open document). */
export const setLinkFollower = (f: Follow) => void (follow = f);
/** Follow a link written in the open document. */
export const followDocLink: Follow = (link, wiki) => follow(link, wiki);

const stemOf = (id: string) => id.slice(id.lastIndexOf("/") + 1).replace(/\.md$/i, "");
const folderOf = (id: string) => (id.includes("/") ? id.slice(0, id.lastIndexOf("/")) : "");

/** The documents `query` may mean, best first: a title starting with it,
 *  a word of the title starting with it, the title or file name holding
 *  it; with nothing typed, the latest changed. */
export function searchTargets(docs: LinkTarget[], query: string, limit = 8): LinkTarget[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...docs].sort((a, b) => (b.modified ?? 0) - (a.modified ?? 0)).slice(0, limit);
  const rank = (d: LinkTarget) => {
    const t = d.title.toLowerCase();
    return t.startsWith(q) ? 0 : t.split(/[^\p{L}\p{N}]+/u).some((w) => w.startsWith(q)) ? 1 : t.includes(q) ? 2 : stemOf(d.id).toLowerCase().includes(q) ? 3 : 9;
  };
  return docs
    .map((d) => ({ d, r: rank(d) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.d.title.length - b.d.title.length)
    .slice(0, limit)
    .map((x) => x.d);
}

/** The wikilink to `doc`, among `docs`: by file name (its path where
 *  another document has that name), showing its title. */
export function linkTo(doc: LinkTarget, docs: LinkTarget[]): string {
  const stem = stemOf(doc.id);
  const shared = docs.some((d) => d.id !== doc.id && stemOf(d.id).toLowerCase() === stem.toLowerCase());
  const target = shared ? doc.id.replace(/\.md$/i, "") : stem;
  // What a wikilink can't hold in its shown text.
  const shown = doc.title.replace(/[[\]|\n]+/g, " ").replace(/\s+/g, " ").trim();
  return shown && shown.toLowerCase() !== target.toLowerCase() ? `[[${target}|${shown}]]` : `[[${target}]]`;
}

let targets: LinkTarget[] = [];
let asked = 0;
/** Read the library's documents again, at most every few seconds: asked
 *  when an editor opens and whenever "[[" is typed, so the list is there
 *  by the time it is shown and follows documents made since. */
function refreshTargets() {
  if (Date.now() - asked < 5000) return;
  asked = Date.now();
  void invoke<LinkTarget[] | null>("list_docs", { templates: false })
    .then((docs) => (targets = (docs ?? []).map(({ id, title, modified }) => ({ id, title, modified }))))
    .catch(() => {});
}

/** "[[" and what is typed after it, up to the cursor. */
const TYPING = /\[\[([^[\]|#\n]{0,60})$/;

const linkPicker = suggest({
  name: "doc-link",
  match: TYPING,
  items(query): SuggestItem[] {
    refreshTargets();
    if (PLACEHOLDER.test(query)) return [];
    return searchTargets(targets, query).map((d) => ({ key: d.id, label: d.title, detail: folderOf(d.id) }));
  },
  apply(view, item, range) {
    const doc = targets.find((d) => d.id === item.key);
    if (!doc) return;
    // Brackets closed already (typed ahead, or closed by the keyboard) go too.
    const closed = view.state.doc.textBetween(range.to, Math.min(range.to + 2, view.state.doc.content.size)) === "]]";
    view.dispatch(view.state.tr.insertText(linkTo(doc, targets), range.from, range.to + (closed ? 2 : 0)));
  },
});

/** A link's decorations: the whole of it while the cursor is in it (to be
 *  changed), else its shown text alone, the brackets and the name hidden. */
function draw(l: DocLink, open: boolean): Decoration[] {
  const attrs = { class: "doc-link", "data-doc-link": l.link };
  const title = `Open “${shownAs(l.link)}” (Alt+click to change the link)`;
  if (open) return [Decoration.inline(l.from, l.to, attrs)];
  const pipe = l.link.indexOf("|");
  const shownFrom = l.to - l.link.length - 2 + (pipe < 0 ? 0 : pipe + 1);
  // An alias of nothing ("[[Name|]]") shows nothing: left as written.
  if (shownFrom >= l.to - 2) return [Decoration.inline(l.from, l.to, { ...attrs, title })];
  return [
    Decoration.inline(l.from, shownFrom, { class: "doc-link-syntax" }),
    Decoration.inline(shownFrom, l.to - 2, { ...attrs, title }),
    Decoration.inline(l.to - 2, l.to, { class: "doc-link-syntax" }),
  ];
}

const drawn = new WeakMap<PMNode, { open: number; set: DecorationSet | null }>();

const linkPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey("doc-links"),
      view(view) {
        refreshTargets();
        return { destroy: hoverDocLinks(view.dom, (l, w) => preview(l, w), isDocHref) };
      },
      props: {
        decorations(state) {
          const links = findDocLinks(state.doc);
          if (!links.length) return null;
          const { from, to } = state.selection;
          const open = links.findIndex((l) => from <= l.to && to >= l.from);
          let was = drawn.get(state.doc);
          if (!was || was.open !== open) {
            was = { open, set: DecorationSet.create(state.doc, links.flatMap((l, i) => draw(l, i === open))) };
            drawn.set(state.doc, was);
          }
          return was.set;
        },
        // A plain press follows the link; with a key held it is a press on
        // text like any other (to put the cursor in the link and change it).
        handleClick(view, pos, event) {
          if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
          if (!(event.target as HTMLElement | null)?.closest?.(".doc-link, .doc-link-syntax")) return false;
          const link = findDocLinks(view.state.doc).find((l) => pos >= l.from && pos <= l.to);
          if (!link) return false;
          follow(link.link, true);
          return true;
        },
      },
    }),
);

export const docLinks = [linkPlugin, linkPicker];
