// Citations typed out by hand: "(Smith, 2024)", "Smith et al. (2024)",
// "[3]". When one matches a source in the references it gets an underline,
// and a click offers to link it: the text becomes a real citation, which
// follows the citation style and keeps the reference list in step.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { analyze, infosFor, REF } from "./references";
import { isAuthorDate, type SourceInfo } from "./citestyle";
import { NARRATIVE } from "./review/model";
import { settings } from "./settings";

export interface HandCitation {
  from: number;
  to: number;
  /** The sources it could be (two by the same author in the same year). */
  labels: string[];
  narrative: boolean;
  text: string;
}

/** Letters only, without accents, lower case: "Müller" is "muller". */
const plain = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "");

const NAME = String.raw`\p{Lu}[\p{L}'’-]+(?:\s+(?:van|von|de|der|da|di|le|la)\s+\p{Lu}[\p{L}'’-]+)?`;
const AUTHORS = String.raw`${NAME}(?:(?:,\s*${NAME})*,?\s+(?:and|&)\s+${NAME}|\s+et\s+al\.?)?`;
const YEAR = String.raw`(?:1[5-9]\d\d|20\d\d)[a-z]?|n\.d\.`;
const PAGES = String.raw`(?:,\s*(?:p|pp)\.?\s*[\d–-]+)?`;
/** "(Smith, 2024)", "(Smith and Jones 2024, p. 3)", "(World Health Organization, 2023)". */
const PARENS = new RegExp(String.raw`\((${AUTHORS}|(?:\p{Lu}[\p{L}'’-]*\s+){1,5}\p{Lu}[\p{L}'’-]*),?\s+(${YEAR})${PAGES}\)`, "gu");
/** "Smith (2024)", "Smith et al. (2024, p. 3)". */
const NARRATIVE_RE = new RegExp(String.raw`(${AUTHORS})\s+\((${YEAR})${PAGES}\)`, "gu");
const NUMBER = /\[(\d{1,3})\]/g;

/** Do the written authors and year fit this source? */
export function fits(info: SourceInfo, authors: string, year: string): boolean {
  const y = year.replace(/\.$/, "");
  const want = info.year ?? "n.d";
  // "2024" fits a source from 2024 (or 2024a); "2024a" only that one.
  if (!(y === want.replace(/\.$/, "") || (/^\d{4}$/.test(y) && want.startsWith(y)))) return false;
  const written = plain(authors.split(/,|\s+(?:and\b|&|et\s+al\b)/)[0]);
  if (!written) return false;
  if (info.names.length) {
    const first = info.names[0];
    // The surname is the last word of the first name ("Ada Lovelace") or
    // all of it for an organisation ("World Health Organization").
    return plain(first) === written || plain(first.split(/\s+/).pop() ?? "") === written;
  }
  return !!info.title && plain(info.title).startsWith(written);
}

/** Hand-written citations in a paragraph's text that match sources. */
type Found = { start: number; end: number; labels: string[]; narrative: boolean };

export function findInText(text: string, infos: Map<string, SourceInfo>, order: Map<string, number>, authorDate: boolean): Found[] {
  const out: Found[] = [];
  const add = (start: number, end: number, labels: string[], narrative: boolean) => {
    if (labels.length && !out.some((o) => start < o.end && end > o.start)) out.push({ start, end, labels, narrative });
  };
  if (authorDate) {
    for (const m of text.matchAll(NARRATIVE_RE)) {
      add(m.index!, m.index! + m[0].length, [...infos].filter(([, i]) => fits(i, m[1], m[2])).map(([k]) => k), true);
    }
    for (const m of text.matchAll(PARENS)) {
      add(m.index!, m.index! + m[0].length, [...infos].filter(([, i]) => fits(i, m[1], m[2])).map(([k]) => k), false);
    }
  } else {
    const byNumber = new Map([...order].map(([k, n]) => [n, k]));
    for (const m of text.matchAll(NUMBER)) {
      const label = byNumber.get(Number(m[1]));
      if (label) add(m.index!, m.index! + m[0].length, [label], false);
    }
  }
  return out.sort((a, b) => a.start - b.start);
}

const cache = new WeakMap<PMNode, HandCitation[]>();

export function findHandCitations(doc: PMNode): HandCitation[] {
  const hit = cache.get(doc);
  if (hit) return hit;
  const infos = infosFor(doc);
  const { order } = analyze(doc);
  const out: HandCitation[] = [];
  if (infos.size) {
    const authorDate = isAuthorDate(settings.citationStyle);
    doc.descendants((node, pos) => {
      if (node.type.name === "footnote_definition" || node.type.name === "heading" || node.type.name === "code_block") return false;
      if (!node.isTextblock) return true;
      // Text runs outside code and links, with their positions.
      node.forEach((child, off) => {
        if (!child.isText || child.marks.some((m) => m.type.name === "inlineCode" || m.type.name === "link")) return;
        const at = pos + 1 + off;
        for (const f of findInText(child.text!, infos, order, authorDate)) {
          out.push({ from: at + f.start, to: at + f.end, labels: f.labels, narrative: f.narrative, text: child.text!.slice(f.start, f.end) });
        }
      });
      return false;
    });
  }
  cache.set(doc, out);
  return out;
}

/** Turn a hand-written citation into a real one, citing `label`. */
export function linkCitation(view: EditorView, h: HandCitation, label: string) {
  const { schema, doc } = view.state;
  const marks = h.narrative ? [schema.marks[NARRATIVE].create()] : [];
  const ref = schema.nodes[REF].create({ label }, null, marks);
  // "fast (Smith, 2024)": the citation shows its own space before it.
  const from = !h.narrative && h.from > 0 && doc.textBetween(h.from - 1, h.from) === " " ? h.from - 1 : h.from;
  view.dispatch(view.state.tr.replaceWith(from, h.to, ref).scrollIntoView());
}

/** The plugin's state: citations left as text ("Leave as text"), for as long as this document is open. */
const key = new PluginKey<Set<string>>("hand-citations");

export const handCitations = $prose(
  () =>
    new Plugin({
      key,
      state: {
        init: () => new Set<string>(),
        apply: (tr, ignored) => {
          const text = tr.getMeta(key) as string | undefined;
          return text ? new Set(ignored).add(text) : ignored;
        },
      },
      props: {
        decorations(state) {
          const ignored = key.getState(state)!;
          const found = findHandCitations(state.doc).filter((h) => !ignored.has(h.text));
          if (!found.length) return null;
          return DecorationSet.create(
            state.doc,
            found.map((h) => Decoration.inline(h.from, h.to, { class: "hand-cite", title: "Matches a source: click to link it" })),
          );
        },
      },
      view(view) {
        const card = document.createElement("div");
        card.className = "claim-card hand-cite-card";
        card.hidden = true;
        document.body.append(card);
        const hide = () => (card.hidden = true);
        const show = (h: HandCitation) => {
          const { defs } = analyze(view.state.doc);
          card.replaceChildren();
          const head = document.createElement("div");
          head.className = "claim-card-head";
          head.textContent = h.labels.length > 1 ? "This matches more than one source" : "This matches a source";
          card.append(head);
          for (const label of h.labels) {
            const row = document.createElement("div");
            row.className = "hand-cite-source";
            const p = document.createElement("p");
            p.textContent = defs.get(label)?.text.slice(0, 160) || label;
            const link = document.createElement("button");
            link.className = "primary";
            link.textContent = h.labels.length > 1 ? "Link to this one" : "Link it";
            link.title = "Make it a real citation of this source: it follows the citation style and stays in step with the references";
            link.addEventListener("mousedown", (e) => e.preventDefault());
            link.addEventListener("click", () => {
              hide();
              linkCitation(view, h, label);
            });
            row.append(p, link);
            card.append(row);
          }
          const actions = document.createElement("div");
          actions.className = "claim-card-actions";
          const ignore = document.createElement("button");
          ignore.className = "ghost";
          ignore.textContent = "Leave as text";
          ignore.addEventListener("mousedown", (e) => e.preventDefault());
          ignore.addEventListener("click", () => {
            hide();
            view.dispatch(view.state.tr.setMeta(key, h.text));
          });
          actions.append(ignore);
          card.append(actions);
          card.hidden = false;
          const rect = view.coordsAtPos(h.from);
          const w = card.offsetWidth;
          card.style.left = `${Math.max(8, Math.min(innerWidth - w - 8, rect.left))}px`;
          card.style.top = `${rect.bottom + 6}px`;
        };
        const onClick = (e: MouseEvent) => {
          const el = (e.target as HTMLElement).closest(".hand-cite");
          if (!el || !view.editable) return hide();
          const pos = view.posAtDOM(el, 0);
          const h = findHandCitations(view.state.doc).find((x) => pos >= x.from && pos <= x.to);
          if (h) show(h);
        };
        view.dom.addEventListener("click", onClick);
        const onDown = (e: MouseEvent) => !card.contains(e.target as Node) && !(e.target as HTMLElement).closest?.(".hand-cite") && hide();
        document.addEventListener("mousedown", onDown);
        // The card goes when the document scrolls under it.
        const scroller = view.dom.closest(".editor-root");
        scroller?.addEventListener("scroll", hide, { passive: true });
        return {
          update(v, prev) {
            if (v.state.doc !== prev.doc) hide();
          },
          destroy() {
            view.dom.removeEventListener("click", onClick);
            document.removeEventListener("mousedown", onDown);
            scroller?.removeEventListener("scroll", hide);
            card.remove();
          },
        };
      },
    }),
);

