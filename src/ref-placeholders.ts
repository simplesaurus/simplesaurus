// References written as placeholders: [[sec:Heading words]], [[fig:id]],
// [[tbl:id]], [[eq:id]], [[thm:id]]. Agents write them (the skill says to),
// and the command turns them into references on save (cli/core.ts). The
// app does too, so they never stay as text:
//
//  - a file opened with one has it turned into its reference
//    (format/meta.ts resolvePlaceholders, called by forEditor);
//  - one typed or pasted becomes its reference once its "]]" is there;
//  - typing "[[sec:" (or fig:, tbl:, eq:, thm:) offers what it can point at.
//
// One that points at nothing is left as written: `check` names it.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type Transaction } from "@milkdown/kit/prose/state";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { isRemote } from "./collab";
import { plainHeading } from "./headings";
import { suggest, type SuggestItem } from "./suggest";
import { ALL_KINDS, insertReference, referenceItems, type RefKind } from "./references";
import { figuresOf } from "./figure-plugin";
import { numberedOf } from "./numbered-plugin";
import { sectionsOf } from "./headings-plugin";

const WHOLE = /\[\[(fig|tbl|eq|thm|sec):\s*([^[\]\n]+?)\s*\]\]/g;

/** What a placeholder points at, as a picker item; null when nothing. The
 *  rule for a section is the command's (headings.ts): the heading whose
 *  words are these, else the first whose words hold them. */
export function placeholderTarget(doc: PMNode, kind: RefKind, words: string): SuggestItem | null {
  if (kind === "sec") {
    const w = plainHeading(words).toLowerCase();
    const secs = sectionsOf(doc);
    const s = secs.find((x) => plainHeading(x.words).toLowerCase() === w) ?? secs.find((x) => plainHeading(x.words).toLowerCase().includes(w));
    return s ? referenceItems(doc, "", ["sec"]).find((i) => i.key === `sec:${s.slug}`) ?? null : null;
  }
  const id = kind === "fig" || words.startsWith(`${kind}-`) ? words : `${kind}-${words}`;
  const f = kind === "fig" ? figuresOf(doc).find((x) => x.id === id) : undefined;
  if (f) return { key: `fig:${f.id}`, label: `Figure ${f.number}` };
  const n = kind === "fig" ? undefined : numberedOf(doc).find((x) => x.id === id);
  return n ? { key: `fig:${n.id}`, label: `${n.word} ${n.number}` } : null;
}

/** Placeholders in the document's plain text (not code, not in a link),
 *  in the textblocks between from and to. */
function placeholdersIn(doc: PMNode, from: number, to: number): { from: number; to: number; kind: RefKind; words: string }[] {
  const out: { from: number; to: number; kind: RefKind; words: string }[] = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (node.type.spec.code) return false;
    if (!node.isTextblock) return true;
    if (!node.textContent.includes("[[")) return false;
    let start = -1;
    let text = "";
    const flush = () => {
      if (start >= 0) for (const m of text.matchAll(WHOLE)) out.push({ from: start + m.index, to: start + m.index + m[0].length, kind: m[1] as RefKind, words: m[2]! });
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
  });
  return out;
}

/** The changed stretch of a set of transactions, in the new document. */
function changed(trs: readonly Transaction[]): { from: number; to: number } | null {
  let spans: [number, number][] = [];
  for (const tr of trs) {
    spans = spans.map(([a, b]) => [tr.mapping.map(a, -1), tr.mapping.map(b, 1)]);
    tr.mapping.maps.forEach((map, k) => {
      const rest = tr.mapping.slice(k + 1);
      map.forEach((_a, _b, start, end) => spans.push([rest.map(start, -1), rest.map(end, 1)]));
    });
  }
  if (!spans.length) return null;
  return { from: Math.min(...spans.map((s) => s[0])), to: Math.max(...spans.map((s) => s[1])) };
}

const typed = $prose(
  () =>
    new Plugin({
      key: new PluginKey("ref-placeholders"),
      appendTransaction(trs, _old, state) {
        if (!trs.some((t) => t.docChanged) || trs.some(isRemote)) return null;
        const r = changed(trs);
        if (!r) return null;
        const found = placeholdersIn(state.doc, Math.max(0, r.from), Math.min(state.doc.content.size, r.to))
          .map((p) => ({ ...p, item: placeholderTarget(state.doc, p.kind, p.words) }))
          .filter((p) => p.item);
        if (!found.length) return null;
        let tr = state.tr;
        // Last first, so the earlier places still hold.
        for (const p of found.reverse()) tr = insertReference(tr, p.item!, p.from, p.to);
        return tr;
      },
    }),
);

/** "[[sec:" and what is typed after it, up to the cursor. */
const TYPING = /\[\[((?:fig|tbl|eq|thm|sec):[^[\]\n]{0,60})$/;
const WORD = { fig: "figure", tbl: "table", eq: "equation", thm: "theorem", sec: "section" } as const;

const picker = suggest({
  name: "ref-placeholder",
  match: TYPING,
  items(query, state): SuggestItem[] {
    const kind = query.slice(0, query.indexOf(":")) as RefKind;
    if (!ALL_KINDS.includes(kind)) return [];
    const q = query.slice(query.indexOf(":") + 1).trim().toLowerCase();
    const items = referenceItems(state.doc, q, [kind]);
    return items.length ? items : [{ key: "none", label: `No ${WORD[kind]} ${q ? "has those words" : "to refer to yet"}`, icon: "·", disabled: true }];
  },
  apply(view, item, range) {
    // Brackets closed already (typed ahead) go too.
    const closed = view.state.doc.textBetween(range.to, Math.min(range.to + 2, view.state.doc.content.size)) === "]]";
    view.dispatch(insertReference(view.state.tr, item, range.from, range.to + (closed ? 2 : 0)).scrollIntoView());
  },
});

export const refPlaceholders = [typed, picker].flat();
