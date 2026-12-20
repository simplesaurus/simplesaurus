// Bibliography built on standard GFM footnotes, so files stay portable:
//
//   Redis keeps everything in memory[^redis-docs].
//
//   [^redis-docs]: Redis Ltd. (2024). *Redis documentation*. https://redis.io/docs
//
// In the editor:
//  - citations show as [1], [2]... numbered by first use (as GitHub does)
//  - clicking a citation jumps to its entry; clicking an entry's number jumps back
//  - citations without an entry are flagged in red, unused entries are dimmed
//  - typing [^ opens a picker of existing sources, plus "new" and "from URL"
//  - typing [^key] by hand becomes a citation; [^key]: at a line start an entry
//  - pasting a URL into an empty entry (or into the picker) looks it up

import { commands } from "./bindings";
import { reveal } from "./culling";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, TextSelection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import { Fragment, Slice, type Node as PMNode, type Schema } from "@milkdown/kit/prose/model";
import { suggest, textBeforeCursor, type SuggestItem } from "./suggest";
import { settings } from "./settings";
import { inText, isAuthorDate, sourceInfos, type CitationStyle, type SourceInfo, entryParts, citesAddress, sourceLinks, type EntryLink, freeKeyAmong, keyForUrl, type Citation } from "./citestyle";
import { FIGREF, NARRATIVE, mapTextblocks } from "./review/model";
import { figuresOf } from "./figure-plugin";
import { numberedOf } from "./numbered-plugin";
import { sectionsOf } from "./headings-plugin";
import { openSourcePanel } from "./source-panel";
import { archivedCopy } from "./archive-store";
import { originalOf } from "./format/archived-url";
import { scrolling } from "./ui";
import { widget } from "./a11y/widgets";

const EDIT_ICON = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/></svg>`;
const BESIDE_ICON = `<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M13.5 4.5v15M15.8 9h2.4M15.8 12h2.4M15.8 15h2.4"/></svg>`;

export const REF = "footnote_reference";
export const DEF = "footnote_definition";

interface Analysis {
  /** label -> citation number, in order of first citation */
  order: Map<string, number>;
  refs: { pos: number; label: string }[];
  defs: Map<string, { pos: number; node: PMNode; text: string }>;
}

const cache = new WeakMap<PMNode, Analysis>();
export function analyze(doc: PMNode): Analysis {
  const hit = cache.get(doc);
  if (hit) return hit;
  const a: Analysis = { order: new Map(), refs: [], defs: new Map() };
  doc.descendants((node, pos) => {
    if (node.type.name === REF) {
      const label = node.attrs.label as string;
      if (!a.order.has(label)) a.order.set(label, a.order.size + 1);
      a.refs.push({ pos, label });
    } else if (node.type.name === DEF) {
      const label = node.attrs.label as string;
      if (!a.defs.has(label)) a.defs.set(label, { pos, node, text: node.textContent.trim() });
    }
  });
  cache.set(doc, a);
  return a;
}

/** A key not yet used by any entry or citation: base, base-2, base-3... */
export function freeKey(state: EditorState, base: string): string {
  const { defs, order } = analyze(state.doc);
  return freeKeyAmong((k) => defs.has(k) || order.has(k), base);
}

export { keyForUrl, type Citation };

export const isUrl = (s: string) => /^(https?:\/\/\S+|10\.\d{4,}\/\S+)$/i.test(s.trim());

// ---------------------------------------------------------------- citations

/** An entry as inline nodes: Author (Year). *Title*. Site. URL (accessed …) */
export function citationNodes(schema: Schema, c: Citation): PMNode[] {
  const em = schema.marks.emphasis;
  const link = schema.marks.link;
  return entryParts(c).map((p) => schema.text(p.text, p.title && em ? [em.create()] : p.href && link ? [link.create({ href: p.href })] : []));
}

/** The fields of an entry written as citationNodes writes them, for the
 *  citation window to edit; null when it has another shape (hand-written). */
export function entryFields(def: PMNode): Citation | null {
  // The entry's text with its link and its italics (the title) known.
  let title = "";
  const own = sourceLinks(entryLinks(def)).find((l) => l.marked);
  const href = own?.href ?? "";
  const label = own?.text ?? "";
  let text = "";
  def.descendants((n) => {
    if (!n.isText) return true;
    if (!title && n.marks.some((m) => m.type.name === "emphasis")) title = n.text!;
    text += n.text;
    return false;
  });
  text = text.trim();
  const accessed = /\(accessed ([^)]+)\)\s*$/.exec(text)?.[1];
  // A source pinned to a version (an organisation document) ends with it.
  const version = /\(version ([0-9a-f]{4,40})\)\s*$/.exec(text)?.[1];
  const url = href || /(https?:\/\/\S+|10\.\d{4,}\/\S+)/.exec(text)?.[1]?.replace(/[>.,;]+$/, "") || "";
  const yearM = /\((\d{4})[a-z]?\)|\((n\.d\.)\)/.exec(text);
  if (!yearM || !url) return null;
  const year = yearM[1] ?? "";
  const titleFirst = !!title && text.startsWith(title);
  const who = titleFirst ? "" : text.slice(0, yearM.index).trim();
  // After "(year). " and the title: an internal record's kind ("[Jira
  // issue]"), then the site, up to the address.
  let rest = text.slice(yearM.index + yearM[0].length).replace(/^\.\s*/, "");
  if (title && rest.startsWith(title)) rest = rest.slice(title.length);
  const kind = /^\s*\[([^\]]+)\]/.exec(rest)?.[1];
  if (kind) rest = rest.slice(rest.indexOf("]") + 1);
  rest = rest.replace(/^\.?\s*/, "");
  const shown = label && label !== url ? label : url;
  const atUrl = rest.indexOf(shown);
  const site = (atUrl > 0 ? rest.slice(0, atUrl) : "").replace(/\.\s*$/, "").trim();
  const doi = /^https:\/\/doi\.org\/(10\..+)$/.exec(url)?.[1];
  return {
    authors: who ? who.split(/,\s*&\s*|\s&\s|(?<=\.),\s+(?=[A-Z][^,]*,)/).map((a) => a.trim()).filter(Boolean) : [],
    date: year,
    title: title || undefined,
    container: site || undefined,
    url: doi ? "" : url,
    doi,
    accessed,
    ...(kind ? { kind } : {}),
    ...(shown !== url ? { label: shown } : {}),
    ...(version ? { version } : {}),
    source: "none",
  };
}

/** Put a citation in the document. New (`insert`): the marker at the
 *  selection, and its entry. Edited (`previous`): the entry replaced, and
 *  every marker renamed if the key changed. */
export function applyCitation(view: EditorView, o: { label: string; previous?: string; nodes: PMNode[]; insert?: { from: number; to: number } }) {
  if (o.previous && o.previous !== o.label) {
    let tr = view.state.tr;
    view.state.doc.descendants((n, pos) => {
      if ((n.type.name === REF || n.type.name === DEF) && n.attrs.label === o.previous) tr = tr.setNodeMarkup(pos, undefined, { ...n.attrs, label: o.label });
    });
    view.dispatch(tr);
  }
  if (o.insert) insertCitation(view, o.insert.from, o.insert.to, o.label);
  // No nodes: cite an entry that's already there, as it is.
  if (o.nodes.length) setEntry(view, o.label, o.nodes);
}

/** Replace the body of entry `label` with `nodes`. */
function setEntry(view: EditorView, label: string, nodes: PMNode[]) {
  const def = analyze(view.state.doc).defs.get(label);
  if (!def) return;
  const para = view.state.schema.nodes.paragraph.create(null, nodes);
  const tr = view.state.tr.replaceWith(def.pos + 1, def.pos + def.node.nodeSize - 1, para);
  view.dispatch(tr.setMeta("addToHistory", true));
}

/** A web address or DOI's details (cite.rs). What nothing was found for is
 *  null from the backend, and left out here. */
export async function lookUp(url: string): Promise<Citation> {
  const c = await commands.citeUrl(url, settings.useCitoid);
  const found: Citation = { authors: c.authors, url: c.url, source: c.source as NonNullable<Citation["source"]> };
  for (const key of ["title", "container", "publisher", "date", "doi"] as const) {
    const value = c[key];
    if (value != null) found[key] = value;
  }
  return found;
}

/** Look a URL up and fill entry `label` with the result. */
export async function fillFromUrl(view: EditorView, label: string, url: string) {
  const schema = view.state.schema;
  setEntry(view, label, [schema.text(`Looking up ${url} …`)]);
  let cite: Citation;
  try {
    cite = await lookUp(url);
  } catch {
    cite = { url, authors: [], source: "none" };
  }
  if (view.isDestroyed) return;
  setEntry(view, label, citationNodes(schema, cite));
}

/** Insert a citation at `from..to`. With `createEntry`, also add an empty
 *  entry at the end of the document if `label` has none yet. Returns the
 *  position of the new entry's text, or null if none was created. */
export function insertCitation(view: EditorView, from: number, to: number, label: string, createEntry = true): number | null {
  const { schema } = view.state;
  const ref = schema.nodes[REF].create({ label });
  let tr = view.state.tr.replaceWith(from, to, ref);
  tr = tr.setSelection(TextSelection.create(tr.doc, from + ref.nodeSize));
  let entryPos: number | null = null;
  if (createEntry && !analyze(view.state.doc).defs.has(label)) {
    const def = schema.nodes[DEF].create({ label }, schema.nodes.paragraph.create());
    entryPos = tr.doc.content.size;
    tr = tr.insert(entryPos, def);
    entryPos += 2; // inside definition > paragraph
  }
  view.dispatch(tr.scrollIntoView());
  return entryPos;
}

/** How the last press was made ("mouse", "touch", "pen"): a click that
 *  follows a tap doesn't always say. */
let lastPointer = "mouse";
if (typeof document !== "undefined") document.addEventListener("pointerdown", (e) => (lastPointer = e.pointerType || "mouse"), true);

export function flash(view: EditorView, pos: number) {
  // (Drawn first, if it is far from the screen: culling.ts.)
  reveal(view, pos);
  const dom = view.nodeDOM(pos) as HTMLElement | null;
  if (!dom) return;
  dom.scrollIntoView?.({ behavior: scrolling(), block: "center" });
  dom.classList.remove("flash");
  void dom.offsetWidth;
  dom.classList.add("flash");
}

// ------------------------------------------------------------------ plugins

/** The reference whose source is open in the side panel: its citations
 *  are highlighted while it is (source-panel.ts sets it). */
let openSource: string | null = null;
export function setOpenSource(label: string | null) {
  if (label === openSource) return;
  openSource = label;
  window.dispatchEvent(new Event("simplesaurus:open-source"));
}

const decorations = $prose(
  () =>
    new Plugin({
      key: new PluginKey("bibliography"),
      view: (view) => {
        // Redraw the highlights when the open source changes.
        const redraw = () => !view.isDestroyed && view.dispatch(view.state.tr.setMeta("simplesaurus:open-source", true));
        window.addEventListener("simplesaurus:open-source", redraw);
        return { destroy: () => window.removeEventListener("simplesaurus:open-source", redraw) };
      },
      props: {
        decorations(state) {
          const { order, refs, defs } = analyze(state.doc);
          const decos: Decoration[] = [];
          const style = settings.citationStyle;
          for (const { pos, label } of refs) {
            const node = state.doc.nodeAt(pos)!;
            const def = defs.get(label);
            let text = citationText(style, label, infosFor(state.doc).get(label), node.marks.some((m) => m.type.name === NARRATIVE));
            // Same spacing as exports: "fast (Smith, 2024)", not "fast(Smith, 2024)".
            if (text && pos > 0 && /\S/.test(state.doc.textBetween(pos - 1, pos, undefined, " "))) text = ` ${text}`;
            decos.push(
              Decoration.node(pos, pos + node.nodeSize, {
                "data-n": String(order.get(label)),
                ...(text ? { "data-cite": text } : {}),
                class: ["cite", def ? "" : "missing", text ? "cite-text" : "", style === "ieee" ? "cite-ieee" : "", label === openSource ? "cite-open" : ""].filter(Boolean).join(" "),
              }),
            );
          }
          let first = true;
          for (const [label, { pos, node }] of [...defs].sort((a, b) => a[1].pos - b[1].pos)) {
            const n = order.get(label);
            decos.push(
              Decoration.node(pos, pos + node.nodeSize, {
                "data-n": n ? String(n) : "–",
                class: `bib${n ? "" : " unused"}${first ? " bib-first" : ""}${label === openSource ? " bib-open" : ""}`,
                title: n ? `[^${label}]: click the number to jump to where it's cited` : `[^${label}] is not cited anywhere`,
              }),
            );
            first = false;
            // Open the source beside the document, at the end of its entry.
            const url = entryUrl(node);
            const para = node.firstChild;
            if (para?.isTextblock) {
              decos.push(
                widget("citation-tools", pos + 1 + para.nodeSize - 1,
                  (view) => {
                    const b = document.createElement("button");
                    b.className = "bib-beside bib-edit";
                    b.contentEditable = "false";
                    b.title = "Edit this citation";
                    b.setAttribute("aria-label", "Edit citation");
                    b.innerHTML = EDIT_ICON;
                    b.addEventListener("mousedown", (e) => e.preventDefault());
                    b.addEventListener("click", () => void import("./cite-dialog").then((m) => m.openCiteDialog(view, { label })));
                    return b;
                  },
                  { side: 2, key: `edit-${label}`, ignoreSelection: true },
                ),
              );
            }
            if (url && para?.isTextblock) {
              const end = pos + 1 + para.nodeSize - 1;
              decos.push(
                widget("citation-tools", end,
                  () => {
                    const b = document.createElement("button");
                    b.className = "bib-beside";
                    b.contentEditable = "false";
                    b.title = "Open this source beside the document";
                    b.setAttribute("aria-label", "Open source beside the document");
                    b.innerHTML = BESIDE_ICON;
                    b.addEventListener("mousedown", (e) => e.preventDefault());
                    b.addEventListener("click", () => openEntrySource(state.doc, label, node));
                    return b;
                  },
                  { side: 1, key: `beside-${label}-${url}`, ignoreSelection: true },
                ),
              );
            }
          }
          return DecorationSet.create(state.doc, decos);
        },

        handleClickOn(view, _pos, node, nodePos, event) {
          const target = event.target as HTMLElement;
          const { defs, refs } = analyze(view.state.doc);
          if (node.type.name === REF) {
            // A tap on a touch screen opens the citation's card instead
            // (cite-preview.ts); the card's "Go to entry" jumps.
            if (lastPointer !== "mouse") return false;
            const def = defs.get(node.attrs.label);
            if (!def) return false;
            // Its source opens beside the document; an entry with no link
            // (a book, say) has nothing to open there, so it is shown instead.
            if (!openEntrySource(view.state.doc, node.attrs.label, def.node)) flash(view, def.pos);
            return true;
          }
          // Only the number gutter of an entry (the <dl>/<dt> itself) jumps back.
          if (node.type.name === DEF && (target.tagName === "DL" || target.tagName === "DT")) {
            const ref = refs.find((r) => r.label === node.attrs.label);
            if (ref) flash(view, ref.pos);
            return !!ref;
          }
          void nodePos;
          return false;
        },

        handleTextInput(view, from, to, text) {
          const before = textBeforeCursor(view.state);
          if (before === null) return false;
          const { $from } = view.state.selection;

          // The space after "[^key]:" is syntax, not content. Kept, it would
          // be saved as "&#x20;".
          if (text === " " && $from.parentOffset === 0 && $from.depth >= 2 && $from.node(-1).type.name === DEF) {
            return true;
          }

          // "[^key]" -> citation
          if (text === "]") {
            const m = /\[\^([^\]\s^]+)$/.exec(before);
            if (!m) return false;
            // Hand-typed: no automatic entry. It shows red until "[^key]:"
            // is written, which is also how other editors behave.
            insertCitation(view, from - m[0].length, to, m[1], false);
            return true;
          }

          // A paragraph that is just a citation, then ":" -> entry
          if (text === ":" && $from.parent.type.name === "paragraph" && $from.depth === 1) {
            const para = $from.parent;
            const only = para.childCount === 1 ? para.firstChild : null;
            if (!only || only.type.name !== REF || $from.parentOffset !== only.nodeSize) return false;
            const label = only.attrs.label as string;
            const { schema } = view.state;
            const start = $from.before();
            const existing = analyze(view.state.doc).defs.get(label);
            if (existing) {
              // Already has an entry: drop this line and put the cursor at
              // the end of the existing entry instead of making a duplicate.
              let tr = view.state.tr.delete(start, $from.after());
              const def = analyze(tr.doc).defs.get(label)!;
              tr = tr.setSelection(TextSelection.near(tr.doc.resolve(def.pos + def.node.nodeSize - 1), -1));
              view.dispatch(tr.scrollIntoView());
              flash(view, def.pos);
              return true;
            }
            const def = schema.nodes[DEF].create({ label }, schema.nodes.paragraph.create());
            let tr = view.state.tr.replaceWith(start, $from.after(), def);
            tr = tr.setSelection(TextSelection.create(tr.doc, start + 2));
            view.dispatch(tr);
            return true;
          }
          return false;
        },

        handlePaste(view, event) {
          const text = event.clipboardData?.getData("text/plain")?.trim() ?? "";
          if (!isUrl(text)) return false;
          const { $from } = view.state.selection;
          // Pasting a URL into an empty bibliography entry looks it up.
          for (let d = $from.depth; d > 0; d--) {
            const node = $from.node(d);
            if (node.type.name === DEF) {
              if (node.textContent.trim() !== "") return false;
              void fillFromUrl(view, node.attrs.label, text);
              return true;
            }
          }
          return false;
        },
      },
    }),
);

const picker = suggest({
  name: "cite",
  match: /\[\^([^\]\s^]*)$/,
  items(query, state): SuggestItem[] {
    const { defs, order } = analyze(state.doc);
    const q = query.toLowerCase();
    if (isUrl(query)) {
      const existing = entryFor(state.doc, query);
      if (existing) return [{ key: `use:${existing}`, label: existing, detail: `Already in the references: cite it again`, icon: order.has(existing) ? `[${order.get(existing)}]` : "·" }];
      return [{ key: "url", label: "Cite this URL", detail: query, icon: "↗" }];
    }
    const found: SuggestItem[] = [...defs]
      .filter(([label, d]) => !q || label.toLowerCase().includes(q) || d.text.toLowerCase().includes(q))
      .sort((a, b) => (order.get(a[0]) ?? 999) - (order.get(b[0]) ?? 999))
      .slice(0, 8)
      .map(([label, d]) => ({
        key: `use:${label}`,
        label,
        detail: d.text.slice(0, 70) || "(empty entry)",
        icon: order.has(label) ? `[${order.get(label)}]` : "·",
      }));
    // Figures, tables, equations, theorems and sections can be referred to
    // from here too ("Figure 2" in the text); sections once something is typed.
    found.push(...referenceItems(state.doc, q, q ? ALL_KINDS : ["fig", "tbl", "eq", "thm"]));
    if (q && !defs.has(query)) {
      found.push({ key: "new", label: `New source “${query}”`, detail: "add an entry at the end", icon: "+" });
    }
    if (!q && found.length === 0) {
      found.push({ key: "hint", label: "Type a short key, or paste a URL", icon: "·", disabled: true });
    }
    return found;
  },
  apply(view, item, range, query) {
    if (item.key === "url") {
      const label = freeKey(view.state, keyForUrl(query));
      insertCitation(view, range.from, range.to, label);
      void fillFromUrl(view, label, query);
    } else if (item.key === "new") {
      const entry = insertCitation(view, range.from, range.to, query);
      if (entry !== null) {
        view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, entry)).scrollIntoView());
      }
    } else if (item.key.startsWith("use:")) {
      insertCitation(view, range.from, range.to, item.key.slice(4));
    } else if (item.key.startsWith("sec:") || item.key.startsWith("fig:")) {
      view.dispatch(insertReference(view.state.tr, item, range.from, range.to).scrollIntoView());
    }
  },
});

/** What a reference can point at, by the word its placeholder starts
 *  with: [[fig:…]], [[tbl:…]], [[eq:…]], [[thm:…]], [[sec:…]]. */
export type RefKind = "fig" | "tbl" | "eq" | "thm" | "sec";
export const ALL_KINDS: RefKind[] = ["fig", "tbl", "eq", "thm", "sec"];
const NUMBERED_KIND = { table: "tbl", equation: "eq" } as Record<string, RefKind>;

/** The things of these kinds in the document that `q` (lower case) finds,
 *  as picker items: key "sec:slug" for a section, "fig:id" for the rest. */
export function referenceItems(doc: PMNode, q: string, kinds: RefKind[]): SuggestItem[] {
  const out: SuggestItem[] = [];
  if (kinds.includes("fig"))
    out.push(...figuresOf(doc)
      .filter((f) => !q || `figure ${f.number} ${f.caption}`.toLowerCase().includes(q) || f.id.includes(q))
      .slice(0, 6)
      .map((f) => ({ key: `fig:${f.id}`, label: `Figure ${f.number}`, detail: f.caption.slice(0, 70), icon: "▣" })));
  out.push(...numberedOf(doc)
    .filter((x) => kinds.includes(NUMBERED_KIND[x.kind] ?? "thm"))
    .filter((x) => !q || `${x.word} ${x.number} ${x.text}`.toLowerCase().includes(q) || x.id.includes(q))
    .slice(0, 6)
    .map((x) => ({ key: `fig:${x.id}`, label: `${x.word} ${x.number}`, detail: x.text.slice(0, 70), icon: x.kind === "table" ? "▦" : x.kind === "equation" ? "∑" : "¶" })));
  if (kinds.includes("sec"))
    out.push(...sectionsOf(doc)
      .filter((x) => !q || `${x.label} ${x.words}`.toLowerCase().includes(q))
      .slice(0, 8)
      .map((x) => ({ key: `sec:${x.slug}`, label: x.label, detail: x.label === x.words ? "Section" : x.words.slice(0, 70), icon: "§" })));
  return out;
}

/** Put a reference from `referenceItems` in place of from–to: a link to
 *  the heading for a section, the numbered reference for the rest. */
export function insertReference(tr: Transaction, item: SuggestItem, from: number, to: number): Transaction {
  const { schema } = tr.doc.type;
  const mark = item.key.startsWith("sec:") ? schema.marks.link! : schema.marks[FIGREF]!;
  const attrs = item.key.startsWith("sec:") ? { href: `#${item.key.slice(4)}` } : { id: item.key.slice(4) };
  return tr.replaceWith(from, to, schema.text(item.label, [mark.create(attrs)])).removeStoredMark(mark);
}

/** The key of the entry for `address` already in the document, if any: a
 *  source is listed once, however many times it's cited. */
export function entryFor(doc: PMNode, address: string): string | null {
  for (const [label, { node }] of analyze(doc).defs) {
    if (citesAddress(sourceLinks(entryLinks(node)).map((l) => l.href), address)) return label;
  }
  return null;
}

/** Remove a source: its entry and every citation of it in the text. */
export function removeCitation(view: EditorView, label: string) {
  const spans: [number, number][] = [];
  view.state.doc.descendants((n, pos) => {
    if ((n.type.name === REF || n.type.name === DEF) && n.attrs.label === label) spans.push([pos, pos + n.nodeSize]);
  });
  let tr = view.state.tr;
  for (const [a, b] of spans.sort((x, y) => y[0] - x[0])) tr = tr.delete(a, b);
  view.dispatch(tr.setMeta("addToHistory", true));
}

/** Refer to a figure at the cursor: "Figure 2" that stays in step. */
export function referToFigure(view: EditorView, id: string, number: number) {
  const { schema, selection } = view.state;
  const text = schema.text(`Figure ${number}`, [schema.marks[FIGREF].create({ id })]);
  view.dispatch(view.state.tr.replaceWith(selection.from, selection.to, text).removeStoredMark(schema.marks[FIGREF]).scrollIntoView());
}

/** Cite a URL at the cursor (used by the toolbar button). */
export function citeUrlAtCursor(view: EditorView, url: string) {
  const { from, to } = view.state.selection;
  const existing = entryFor(view.state.doc, url);
  if (existing) return void insertCitation(view, from, to, existing);
  const label = freeKey(view.state, keyForUrl(url));
  insertCitation(view, from, to, label);
  void fillFromUrl(view, label, url);
}

/** How citation `label` reads in the text under `style`, or null when the
 *  style shows numbers. */
export function citationText(style: CitationStyle, label: string, info: SourceInfo | undefined, narrative: boolean): string | null {
  if (!isAuthorDate(style)) return null;
  return inText(style, info ?? { names: [], etAl: false, year: null }, narrative, `“${label}”`);
}

/** An entry's text with its italics marked "*…*" as in Markdown: a title in
 *  italics where the author would be is a work with no author. */
function withEmphasis(def: PMNode): string {
  let out = "";
  let em = false;
  def.descendants((n) => {
    if (n.isBlock && n !== def && out) out += em ? "* " : " ";
    if (n.isBlock && n !== def && em) em = false;
    if (!n.isText) return true;
    const e = n.marks.some((m) => m.type.name === "emphasis");
    if (e !== em) {
      out += "*";
      em = e;
    }
    out += n.text;
    return false;
  });
  return (em ? out + "*" : out).trim();
}

const infoCache = new WeakMap<PMNode, Map<string, SourceInfo>>();
/** Every entry's author and year, with same-author-same-year works lettered. */
export function infosFor(doc: PMNode): Map<string, SourceInfo> {
  const hit = infoCache.get(doc);
  if (hit) return hit;
  const { defs, order } = analyze(doc);
  const infos = sourceInfos(
    new Map([...defs].map(([k, d]) => [k, withEmphasis(d.node)])),
    [...order].sort((a, b) => a[1] - b[1]).map(([k]) => k),
  );
  infoCache.set(doc, infos);
  return infos;
}

/** A copy of `doc` whose bibliography entries show their year letters. */
function lettered(doc: PMNode, infos: Map<string, SourceInfo>): PMNode {
  let tr: PMNode = doc;
  const edits: { from: number; to: number; text: string }[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== DEF) return true;
    const m = infos.get(node.attrs.label)?.year?.match(/^(\d{4}|n\.d\.)-?([a-z])$/);
    if (!m) return false;
    let done = false;
    node.descendants((t, p) => {
      if (done) return false;
      if (!t.isText) return true;
      const i = t.text!.indexOf(`(${m[1]})`);
      if (i >= 0) {
        const at = pos + 1 + p + i + 1 + m[1].length;
        edits.push({ from: at, to: at, text: (m[1] === "n.d." ? "-" : "") + m[2] });
        done = true;
      }
      return false;
    });
    return false;
  });
  for (const e of edits.sort((a, b) => b.from - a.from)) {
    const $p = tr.resolve(e.from);
    const parent = $p.parent;
    const offset = $p.parentOffset;
    const child = parent.childAfter(offset).node ?? parent.childBefore(offset).node;
    const marks = child?.marks ?? [];
    tr = tr.replace(e.from, e.to, new Slice(Fragment.from(doc.type.schema.text(e.text, marks)), 0, 0));
  }
  return tr;
}

/** A copy of `doc` for export, with the in-text form of every citation
 *  written in front of its footnote marker, e.g. "fast (Smith, 2024)[^s]". */
export function withInTextCitations(doc: PMNode, style: CitationStyle): PMNode {
  if (!isAuthorDate(style)) return doc;
  const infos = infosFor(doc);
  const schema = doc.type.schema;
  // The reference list carries the same letters as the text: "(2026a)".
  doc = lettered(doc, infos);
  return mapTextblocks(doc, (block) => {
    let any = false;
    block.forEach((c) => (any ||= c.type.name === REF));
    if (!any) return null;
    const out: PMNode[] = [];
    block.forEach((c) => {
      if (c.type.name !== REF) return void out.push(c);
      const narrative = c.marks.some((m) => m.type.name === NARRATIVE);
      const text = citationText(style, c.attrs.label, infos.get(c.attrs.label), narrative);
      // A note of the writer's keeps its number.
      if (text === null) return void out.push(c);
      const prev = out[out.length - 1];
      const space = prev?.isText && !/\s$/.test(prev.text!) ? " " : "";
      out.push(schema.text(space + text), c.mark(c.marks.filter((m) => m.type.name !== NARRATIVE)));
    });
    return out;
  });
}

/** Open a bibliography entry's source in the panel beside the document.
 *  False when the entry has no link to open. */
export function openEntrySource(doc: PMNode, label: string, def: PMNode): boolean {
  const url = entryUrl(def);
  if (!url) return false;
  void openSourcePanel({ url, title: def.textContent.slice(0, 140), archived: archivedCopy(doc, url), label });
  return true;
}

/** Every link in an entry, in order: marked as one, or an address (or DOI)
 *  in plain text. */
function entryLinks(def: PMNode): (EntryLink & { marked: boolean })[] {
  const out: (EntryLink & { marked: boolean })[] = [];
  def.descendants((n) => {
    if (!n.isText) return true;
    const link = n.marks.find((m) => m.type.name === "link");
    if (link) out.push({ text: n.text!, href: link.attrs.href, marked: true });
    else for (const m of n.text!.matchAll(/https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:[^\s<>().,;:!?'"]|\([^\s<>()]*\))|10\.\d{4,}\/[^\s<>]+/g)) out.push({ text: m[0], href: m[0], marked: false });
    return false;
  });
  return out;
}

/** The web address of an entry's source (its link, or a bare URL). */
export function entryUrl(def: PMNode): string | null {
  const own = sourceLinks(entryLinks(def)).find((l) => /^https?:/.test(l.href));
  // An archived copy's page (format/archive.ts): the copy is archivedCopy's.
  return own ? originalOf(own.href) : null;
}

/** Switch one citation between "(Smith, 2024)" and "Smith (2024)". */
export function setNarrative(view: EditorView, pos: number, narrative: boolean) {
  const type = view.state.schema.marks[NARRATIVE];
  const tr = narrative ? view.state.tr.addMark(pos, pos + 1, type.create()) : view.state.tr.removeMark(pos, pos + 1, type);
  view.dispatch(tr);
}

// (The preview on hover is its own plugin, cite-preview.ts, registered
// beside this list in app.ts: holding it here made this module need that
// one to have loaded first, and the two import each other.)
export const references = [decorations, picker];
