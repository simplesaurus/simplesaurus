// Links from one document to another, followed with a press: a wikilink
// "[[Name]]" (plain text in the editor, drawn here as a link) and a
// Markdown link to a .md file (link-popup.ts hands those over). Which
// document a link finds is the backend's rule (links.rs `find`), the one
// links are kept working by when documents move.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { descend, perBlock } from "./per-block";

/** A wikilink in the editor's text: `link` is what is between its brackets. */
export interface DocLink { from: number; to: number; link: string }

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

/** Wikilinks in the document's plain text: not in code, not inside a link. */
export const findDocLinks: (doc: PMNode) => DocLink[] = perBlock<DocLink>(
  (top, at, out) =>
    descend(top, at, (node, pos) => {
      if (node.type.spec.code) return false;
      if (!node.isTextblock) return true;
      let start = -1;
      let text = "";
      const flush = () => {
        if (start >= 0) for (const [a, b, link] of wikilinksIn(text)) out.push({ from: start + a, to: start + b, link });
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

/** Whether a Markdown link's destination is a document of the library
 *  (a path to a .md file) and not a web address or a heading. */
export const isDocHref = (href: string): boolean => !/^[a-z][a-z0-9+.-]*:/i.test(href) && !href.startsWith("/") && /\.md(?:#.*)?$/i.test(href.replace(/^<|>$/g, ""));

/** What a link shows a reader: its alias, else its name. */
export const shownAs = (link: string): string => (link.includes("|") ? link.slice(link.indexOf("|") + 1) : link).trim();

type Follow = (link: string, wiki: boolean) => void;
let follow: Follow = () => {};
/** Who opens what a link finds (app.ts: it knows the open document). */
export const setLinkFollower = (f: Follow) => void (follow = f);
/** Follow a link written in the open document. */
export const followDocLink: Follow = (link, wiki) => follow(link, wiki);

const drawn = new WeakMap<PMNode, DecorationSet | null>();

export const docLinks = $prose(
  () =>
    new Plugin({
      key: new PluginKey("doc-links"),
      props: {
        decorations(state) {
          let set = drawn.get(state.doc);
          if (set === undefined) {
            const links = findDocLinks(state.doc);
            set = links.length ? DecorationSet.create(state.doc, links.map((l) => Decoration.inline(l.from, l.to, { class: "doc-link", title: `Open “${shownAs(l.link)}” (Alt+click to edit the link)` }))) : null;
            drawn.set(state.doc, set);
          }
          return set;
        },
        // A plain press follows the link; with a key held it is a press on
        // text like any other (to put the cursor in the link and change it).
        handleClick(view, pos, event) {
          if (event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return false;
          if (!(event.target as HTMLElement | null)?.closest?.(".doc-link")) return false;
          const link = findDocLinks(view.state.doc).find((l) => pos >= l.from && pos <= l.to);
          if (!link) return false;
          follow(link.link, true);
          return true;
        },
      },
    }),
);
