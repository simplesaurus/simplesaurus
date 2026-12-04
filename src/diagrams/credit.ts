// A chart whose data was imported from a link says so under it, with a
// citation of the link: "Data from Smith (2024)." in the caption of a
// numbered figure, or on a line of its own under a chart with no caption.
// The link gets an entry in the references (looked up like any cited
// address), or its entry is cited again if it has one already.

import type { EditorView } from "@milkdown/kit/prose/view";
import { DEF, analyze, entryFor, fillFromUrl, freeKey, keyForUrl } from "../references";
import { CREDIT_LEAD, creditNodes, findLinks, setDiagramCaption } from "./plugin";

/** Credit the chart drawn at `blockPos` to `url`. `caption`: the caption it
 *  was given ("" for none). */
export function creditChart(view: EditorView, blockPos: number, caption: string, url: string) {
  const before = view.state;
  const known = entryFor(before.doc, url);
  const key = known ?? freeKey(before, keyForUrl(url));
  if (caption.trim()) setDiagramCaption(view, blockPos, caption, key);
  else {
    const { state } = view;
    const link = findLinks(state.doc).find((l) => l.block === blockPos);
    const block = state.doc.nodeAt(blockPos);
    if (!block) return;
    // Under its table, where it has one: the table stays next to the drawing.
    const table = link?.table !== undefined ? state.doc.nodeAt(link.table) : null;
    const at = table ? link!.table! + table.nodeSize : blockPos + block.nodeSize;
    const para = state.schema.nodes.paragraph!.create(null, creditNodes(state.schema, key));
    const old = state.doc.nodeAt(at);
    // Data imported again: the line that was there is replaced.
    const tr = old?.type.name === "paragraph" && old.textContent.startsWith(CREDIT_LEAD.trim()) ? state.tr.replaceWith(at, at + old.nodeSize, para) : state.tr.insert(at, para);
    view.dispatch(tr);
  }
  if (known || analyze(view.state.doc).defs.has(key)) return;
  const { state } = view;
  view.dispatch(state.tr.insert(state.doc.content.size, state.schema.nodes[DEF]!.create({ label: key }, state.schema.nodes.paragraph!.create())));
  void fillFromUrl(view, key, url);
}
