// Decisions in the editor (format: decisions/format.ts). The comments that
// mark a decision are hidden; the blocks between them are drawn as one box,
// with a heading for the decision and one for each option, and a button to
// choose each. Once one is chosen, the others fold away under "Options not
// chosen", and the choice can be changed.
//
// The text inside stays ordinary, editable document text: the box is only
// decorations, so diagrams, citations and suggestions inside work as they
// do anywhere else.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { RE_END, parseOption, parseStart, plainLine, startLine } from "./format";
import { markInternal } from "../meta-blocks";
import { el, openOverlay, toast } from "../ui";

interface OptionInDoc {
  key: string;
  recommended: boolean;
  title: string;
  /** Its comment, then its blocks up to the next comment. */
  marker: number;
  from: number;
  to: number;
}

export interface DecisionInDoc {
  id: string;
  question: string;
  chose: string | null;
  why: string;
  /** The first comment (its node), and the end of the last. */
  start: number;
  startSize: number;
  end: number;
  endMarker: number;
  introFrom: number;
  options: OptionInDoc[];
}

/** A comment on a line of its own: a paragraph holding one html node. */
function commentText(node: PMNode): string | null {
  if (node.type.name !== "paragraph" || node.childCount !== 1 || node.firstChild!.type.name !== "html") return null;
  return String(node.firstChild!.attrs.value).trim();
}

const cache = new WeakMap<PMNode, { decisions: DecisionInDoc[]; markers: { pos: number; size: number }[] }>();

/** The whole decisions in a document, and every marker (whole or not). */
export function scanDecisions(doc: PMNode) {
  const hit = cache.get(doc);
  if (hit) return hit;
  const tops: { node: PMNode; pos: number; text: string | null }[] = [];
  doc.forEach((node, pos) => tops.push({ node, pos, text: commentText(node) }));
  const markers: { pos: number; size: number }[] = [];
  const decisions: DecisionInDoc[] = [];
  for (const t of tops) if (t.text && (parseStart(t.text) || parseOption(t.text) || RE_END.test(t.text))) markers.push({ pos: t.pos, size: t.node.nodeSize });
  for (let i = 0; i < tops.length; i++) {
    const head = tops[i].text ? parseStart(tops[i].text!) : null;
    if (!head) continue;
    const opts: { key: string; recommended: boolean; at: number }[] = [];
    let j = i + 1;
    let end = -1;
    for (; j < tops.length; j++) {
      const t = tops[j].text;
      if (!t) continue;
      const o = parseOption(t);
      if (o) opts.push({ ...o, at: j });
      else if (RE_END.test(t)) {
        end = j;
        break;
      } else if (parseStart(t)) break;
    }
    if (end < 0 || !opts.length) continue;
    const posOf = (k: number) => tops[k].pos;
    const options = opts.map((o, k) => {
      const next = k + 1 < opts.length ? opts[k + 1].at : end;
      const first = tops[o.at + 1];
      return {
        key: o.key,
        recommended: o.recommended,
        title: (o.at + 1 < next && plainLine(first.node.textContent)) || `Option ${o.key.toUpperCase()}`,
        marker: posOf(o.at),
        from: posOf(o.at) + tops[o.at].node.nodeSize,
        to: posOf(next),
      };
    });
    const introFirst = i + 1 < opts[0].at ? tops[i + 1].node.textContent : "";
    decisions.push({
      id: head.id,
      question: plainLine(introFirst).replace(/^Decision:\s*/i, "") || "Decision",
      chose: head.chose && options.some((o) => o.key === head.chose) ? head.chose : null,
      why: head.why,
      start: posOf(i),
      startSize: tops[i].node.nodeSize,
      introFrom: posOf(i) + tops[i].node.nodeSize,
      endMarker: posOf(end),
      end: posOf(end) + tops[end].node.nodeSize,
      options,
    });
    i = end;
  }
  const found = { decisions, markers };
  cache.set(doc, found);
  return found;
}

/** Choose option `key` (null: open the decision again), as the app's own
 *  change: Suggesting mode leaves it alone. */
export function setChoice(view: EditorView, id: string, key: string | null, why = "") {
  const d = scanDecisions(view.state.doc).decisions.find((x) => x.id === id);
  if (!d) return;
  const node = view.state.doc.nodeAt(d.start)!;
  const html = node.firstChild!;
  const tr = view.state.tr.setNodeMarkup(d.start + 1, null, { ...html.attrs, value: startLine(id, key, why) });
  view.dispatch(markInternal(tr));
}

// ------------------------------------------------------------------ view

const key = new PluginKey<Set<string>>("decisions");
/** The decisions whose other options are shown (folded by default). */
const NONE = new Set<string>();
const unfolded = (state: EditorState) => key.getState(state) ?? NONE;

function chip(text: string, cls = "") {
  return el("span", `decision-chip ${cls}`.trim(), text);
}

function button(text: string, cls: string, title: string, onClick: () => void) {
  const b = el("button", cls, text);
  b.title = title;
  b.type = "button";
  b.addEventListener("mousedown", (e) => e.preventDefault());
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return b;
}

/** Ask why (optional) and record the choice. */
function chooseDialog(view: EditorView, d: DecisionInDoc, o: OptionInDoc) {
  const dialog = el("div", "dialog confirm-dialog decision-dialog");
  dialog.append(el("h2", undefined, `Choose “${o.title}”?`));
  const label = el("label", "decision-why-label", "Why this one (optional)");
  const input = el("input");
  input.placeholder = "So Claude, and later readers, know why";
  label.append(input);
  const cancel = el("button", "ghost", "Cancel");
  const go = el("button", "primary", "Choose");
  const actions = el("div", "dialog-actions");
  actions.append(cancel, go);
  dialog.append(label, actions);
  const close = openOverlay(dialog);
  const done = () => {
    setChoice(view, d.id, o.key, input.value);
    close();
    toast(`Chose “${o.title}”. If Claude is waiting on this decision, it carries on now.`);
  };
  cancel.addEventListener("click", close);
  go.addEventListener("click", done);
  input.addEventListener("keydown", (e) => e.key === "Enter" && done());
  input.focus();
}

function headWidget(d: DecisionInDoc) {
  return () => {
    const head = el("div", "decision-head");
    head.contentEditable = "false";
    head.append(el("span", "decision-label", "Decision"));
    const chosen = d.options.find((o) => o.key === d.chose);
    if (chosen) {
      head.append(chip("Decided", "done"));
      head.classList.add("decided");
    } else {
      head.append(chip(`${d.options.length} options to choose from`));
      head.append(el("span", "decision-how", "Read them, then press Choose on the one you want."));
    }
    return head;
  };
}

function optionWidget(d: DecisionInDoc, o: OptionInDoc, i: number) {
  return (view: EditorView) => {
    const head = el("div", "decision-option-head");
    head.contentEditable = "false";
    const letter = String.fromCharCode(65 + i);
    head.append(el("span", "decision-option-letter", letter), el("span", "decision-option-word", `Option ${letter}`));
    if (o.recommended) head.append(chip("Claude recommends", "recommended"));
    if (d.chose === o.key) head.append(chip("Chosen", "done"));
    else if (d.chose) head.append(chip("Not chosen"));
    head.append(el("span", "decision-spacer"));
    // Drawn whether or not the document can be edited yet (it loads read-only
    // and the widget is kept): CSS hides it in a read-only view, and a click
    // checks again.
    if (!d.chose) head.append(button(`Choose ${letter}`, "primary decision-choose decision-edit", `Choose “${o.title}” for this decision`, () => view.editable && chooseDialog(view, d, o)));
    return head;
  };
}

function footWidget(d: DecisionInDoc, open: boolean) {
  return (view: EditorView) => {
    const foot = el("div", "decision-foot");
    foot.contentEditable = "false";
    if (!d.chose) {
      foot.append(el("span", "decision-hint", "Read each option, then choose one. Claude carries on from your choice."));
      return foot;
    }
    const why = el("span", "decision-why", d.why ? `Why: ${d.why}` : "No reason given.");
    foot.append(why, el("span", "decision-spacer"));
    const others = d.options.length - 1;
    foot.append(
      button(open ? "Hide the options not chosen" : `Show the options not chosen (${others})`, "text-button", "The options that were considered for this decision", () => {
        const next = new Set(unfolded(view.state));
        if (open) next.delete(d.id);
        else next.add(d.id);
        view.dispatch(view.state.tr.setMeta(key, next));
      }),
    );
    foot.append(button("Change", "text-button decision-edit", "Open this decision again to choose another option", () => view.editable && setChoice(view, d.id, null)));
    return foot;
  };
}

// Per document and set of unfolded decisions: moving the cursor makes a
// new state but needn't make the decorations again.
const decoCache = new WeakMap<PMNode, { shown: Set<string>; set: DecorationSet }>();

function decorations(state: EditorState): DecorationSet {
  const hit = decoCache.get(state.doc);
  if (hit && hit.shown === unfolded(state)) return hit.set;
  const { decisions, markers } = scanDecisions(state.doc);
  if (!markers.length) return DecorationSet.empty;
  const decos: Decoration[] = markers.map((m) => Decoration.node(m.pos, m.pos + m.size, { class: "decision-marker" }));
  const shown = unfolded(state);
  // `first`: a class for the first block too (the question, an option's title).
  const blocks = (from: number, to: number, cls: string, first = "") => {
    let n0 = true;
    state.doc.nodesBetween(from, to, (n, pos) => {
      if (pos >= from && pos < to) {
        decos.push(Decoration.node(pos, pos + n.nodeSize, { class: n0 && first ? `${cls} ${first}` : cls }));
        n0 = false;
      }
      return false;
    });
  };
  for (const d of decisions) {
    const open = shown.has(d.id);
    // Each widget's key says everything it shows, so it's made again only when that changes.
    const sig = `${d.id}:${d.chose}:${d.why}`;
    decos.push(Decoration.widget(d.introFrom, headWidget(d), { side: -1, key: `dh:${sig}:${d.question}`, ignoreSelection: true }));
    blocks(d.introFrom, d.options[0].marker, "decision-part decision-intro", "decision-question");
    d.options.forEach((o, i) => {
      const folded = !!d.chose && d.chose !== o.key && !open;
      const cls = `decision-part decision-option${d.chose === o.key ? " chosen" : ""}${d.chose && d.chose !== o.key ? " not-chosen" : ""}${folded ? " folded" : ""}`;
      if (!folded) decos.push(Decoration.widget(o.from, optionWidget(d, o, i), { side: -1, key: `do:${sig}:${o.key}:${o.recommended}:${o.title}`, ignoreSelection: true }));
      blocks(o.from, o.to, cls, "decision-option-title");
    });
    decos.push(Decoration.widget(d.endMarker, footWidget(d, open), { side: -1, key: `df:${sig}:${open}`, ignoreSelection: true }));
  }
  const set = DecorationSet.create(state.doc, decos);
  decoCache.set(state.doc, { shown: unfolded(state), set });
  return set;
}

export const decisionsPlugin = $prose(
  () =>
    new Plugin<Set<string>>({
      key,
      state: {
        init: () => NONE,
        apply: (tr, value) => (tr.getMeta(key) as Set<string> | undefined) ?? value,
      },
      props: {
        decorations,
      },
    }),
);
