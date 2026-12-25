// Word count, as markers count it: the writer's own text, the in-text
// citations ("(Smith & Lee, 2024)" in an author-date style) and the
// reference list, apart, so an assignment's limit can be checked with or
// without them. Shown under the title ("1,234 words", "120 of 1,234 words"
// with a selection); click it for the breakdown and what to include.
//
// A formula, `$…$` in a line or a block of maths, counts as one word,
// however long its TeX.

import { mathSpans } from "./format/maths";
import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey } from "@milkdown/kit/prose/state";
import type { EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { DEF, REF, citationText, infosFor } from "./references";
import { DEL, NARRATIVE } from "./review/model";
import { metaOf } from "./meta-blocks";
import { isAuthorDate, STYLES, type CitationStyle } from "./citestyle";
import { settings, update } from "./settings";
import { el, openOverlay } from "./ui";
import { wordsIn } from "./format/words";

export { wordsIn };

export interface WordCounts {
  /** The writer's own text: headings, paragraphs, lists, tables, captions. */
  text: number;
  /** In-text citations as the style writes them (0 for numbered styles). */
  citations: number;
  /** The reference list. */
  references: number;
}

/** Each paragraph's words of text, for a count of the whole document. */
const textWords = new WeakMap<PMNode, number>();

/** Count `doc`, or only the part between `range.from` and `range.to`.
 *  Pending deletions (struck through) and hidden blocks don't count. */
export function countWords(doc: PMNode, style: CitationStyle, range?: { from: number; to: number }): WordCounts {
  const infos = isAuthorDate(style) ? infosFor(doc) : null;
  const n: WordCounts = { text: 0, citations: 0, references: 0 };
  const outside = (from: number, to: number) => !!range && (to <= range.from || from >= range.to);
  doc.descendants((node, pos) => {
    if (outside(pos, pos + node.nodeSize)) return false;
    if (node.type.name === DEF) {
      n.references += wordsIn(node.textBetween(0, node.content.size, " ", " "));
      return false;
    }
    if (metaOf(node)) return false;
    if (!node.isTextblock) return true;
    // A drawing made by hand is points, not words.
    if (node.type.name === "code_block" && node.attrs.language === "drawing") return false;
    if (node.type.name === "math_block") {
      if (node.textContent.trim()) n.text++;
      return false;
    }
    // (Counted once for as long as the paragraph is the same.)
    const was = range ? undefined : textWords.get(node);
    let text = "";
    node.forEach((c, off) => {
      const at = pos + 1 + off;
      if (outside(at, at + c.nodeSize)) return void (text += " ");
      if (c.type.name === REF) {
        if (infos) n.citations += wordsIn(citationText(style, c.attrs.label, infos.get(c.attrs.label), c.marks.some((m) => m.type.name === NARRATIVE)) ?? "");
        return void (text += " ");
      }
      if (was !== undefined) return;
      if (!c.isText || c.marks.some((m) => m.type.name === DEL)) return void (text += " ");
      // Each formula: one word ("x" in its place, as long as it was).
      let t = c.text!;
      if (!c.marks.some((m) => m.type.name === "inlineCode")) for (const m of mathSpans(t)) t = `${t.slice(0, m.from)} x${" ".repeat(m.to - m.from - 2)}${t.slice(m.to)}`;
      text += range ? t.slice(Math.max(0, range.from - at), Math.max(0, range.to - at)) : t;
    });
    const words = was ?? wordsIn(text);
    if (!range) textWords.set(node, words);
    n.text += words;
    return false;
  });
  return n;
}

/** The number the label shows: the text, plus what Settings include. */
export const counted = (c: WordCounts) => c.text + (settings.countCitations ? c.citations : 0) + (settings.countReferences ? c.references : 0);

const fmt = (n: number) => n.toLocaleString();
const plural = (n: number) => `${fmt(n)} ${n === 1 ? "word" : "words"}`;

/** The word count under the title: `label` shows it; clicking opens the breakdown. */
export function wordCounter(label: HTMLButtonElement) {
  return $prose(
    () =>
      new Plugin({
        key: new PluginKey("word-count"),
        view(view) {
          let timer = 0;
          const draw = () => {
            if (view.isDestroyed) return;
            const { doc, selection } = view.state;
            const all = counted(countWords(doc, settings.citationStyle));
            const part = selection.empty ? null : counted(countWords(doc, settings.citationStyle, selection));
            label.textContent = part === null ? plural(all) : `${fmt(part)} of ${plural(all)}`;
          };
          const later = () => {
            clearTimeout(timer);
            timer = window.setTimeout(draw, 250);
          };
          const open = () => openBreakdown(view, draw);
          label.addEventListener("click", open);
          window.addEventListener("simplesaurus:settings", later);
          draw();
          return {
            update: (v, prev) => void ((v.state.doc !== prev.doc || !v.state.selection.eq(prev.selection)) && later()),
            destroy: () => {
              clearTimeout(timer);
              label.removeEventListener("click", open);
              window.removeEventListener("simplesaurus:settings", later);
            },
          };
        },
      }),
  );
}

/** The breakdown, with what the count includes. `changed` redraws the label. */
function openBreakdown(view: EditorView, changed: () => void) {
  const style = settings.citationStyle;
  const all = countWords(view.state.doc, style);
  const sel = view.state.selection.empty ? null : countWords(view.state.doc, style, view.state.selection);
  const dialog = el("div", "dialog confirm-dialog word-count-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Word count");
  const total = el("div", "word-count-total");
  const table = el("table", "word-count-table");
  const row = (name: string, value: number, note = "") => {
    const tr = el("tr");
    const th = el("th", undefined, name);
    if (note) th.append(el("small", undefined, note));
    tr.append(th, el("td", undefined, fmt(value)));
    table.append(tr);
  };
  row("Your text", all.text, "headings, paragraphs, lists, tables and captions");
  if (isAuthorDate(style)) row("In-text citations", all.citations, STYLES.find((s) => s.id === style)?.name ?? "");
  row("Reference list", all.references);
  const switches = el("div", "word-count-switches");
  const toggle = (label: string, key: "countCitations" | "countReferences", hidden = false) => {
    const line = el("label", "word-count-switch");
    const sw = el("span", "switch");
    const box = el("input");
    box.type = "checkbox";
    box.checked = settings[key];
    sw.append(box, el("span"));
    box.addEventListener("change", async () => {
      await update({ [key]: box.checked });
      draw();
      changed();
    });
    line.append(sw, label);
    line.hidden = hidden;
    switches.append(line);
  };
  toggle("Count in-text citations", "countCitations", !isAuthorDate(style));
  toggle("Count the reference list", "countReferences");
  const draw = () => {
    total.replaceChildren(el("strong", undefined, plural(counted(all))), ...(sel ? [el("span", undefined, ` · ${fmt(counted(sel))} selected`)] : []));
  };
  draw();
  const actions = el("div", "dialog-actions");
  const done = el("button", "primary", "Done");
  actions.append(done);
  dialog.append(el("h2", undefined, "Word count"), total, table, switches, actions);
  const close = openOverlay(dialog, { window: { kind: "wordCount" }, onClose: () => view.focus() });
  done.addEventListener("click", close);
  done.focus();
}
