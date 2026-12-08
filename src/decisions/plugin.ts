// Decisions in the editor (format: decisions/format.ts). The decision's
// heading, its options' headings and the blocks between are drawn as one
// box, with a Choose button on each option; the list of boxes to tick at
// the end, which other editors use, is hidden (the buttons tick it). Once
// one is chosen, the others fold away and the choice can be changed.
//
// The text inside stays ordinary, editable document text: the box is only
// decorations, so diagrams, citations and suggestions inside work as they
// do anywhere else.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { RE_CHOOSE, RE_DECISION_HEAD, RE_WHY, parseOptionHead } from "./format";
import { markInternal } from "../meta-blocks";
import { el, openOverlay, toast } from "../ui";
import { widget } from "../a11y/widgets";

interface Block {
  pos: number;
  size: number;
}

interface OptionInDoc {
  key: string;
  recommended: boolean;
  title: string;
  /** Its heading, then its blocks up to the next option (or the list). */
  head: Block;
  /** Where "(recommended)" is in the heading's text, if it is. */
  rec: [number, number] | null;
  from: number;
  to: number;
}

export interface DecisionInDoc {
  id: string;
  question: string;
  chose: string | null;
  ticked: string[];
  why: string;
  head: Block;
  introFrom: number;
  options: OptionInDoc[];
  /** "Choose one:" (if there) and the list: the app's buttons stand in for them. */
  choose: Block | null;
  list: Block;
  whyBlock: Block | null;
  end: number;
}

const cache = new WeakMap<PMNode, { decisions: DecisionInDoc[] }>();

const levelOf = (n: PMNode) => (n.type.name === "heading" ? Number(n.attrs.level) : 0);

/** A list whose items are all ticked or not ("- [ ] A. …"): its items' letters and ticks. */
function tickList(n: PMNode): { key: string; checked: boolean }[] | null {
  if (n.type.name !== "bullet_list") return null;
  const out: { key: string; checked: boolean }[] = [];
  let ok = true;
  n.forEach((item) => {
    const m = /^\s*([A-Za-z])\b/.exec(item.textContent);
    if (item.attrs.checked == null || !m) ok = false;
    else out.push({ key: m[1].toLowerCase(), checked: !!item.attrs.checked });
  });
  return ok && out.length ? out : null;
}

/** The decisions in a document (decisions/format.ts has the form). */
export function scanDecisions(doc: PMNode) {
  const hit = cache.get(doc);
  if (hit) return hit;
  const tops: { node: PMNode; pos: number }[] = [];
  doc.forEach((node, pos) => tops.push({ node, pos }));
  const decisions: DecisionInDoc[] = [];
  for (let i = 0; i < tops.length; i++) {
    const level = levelOf(tops[i].node);
    const h = level && level <= 5 ? RE_DECISION_HEAD.exec(`${"#".repeat(level)} ${tops[i].node.textContent}`) : null;
    if (!h) continue;
    let stop = i + 1;
    while (stop < tops.length && !(levelOf(tops[stop].node) && levelOf(tops[stop].node) <= level)) stop++;
    const opts: { at: number; key: string; title: string; recommended: boolean }[] = [];
    for (let j = i + 1; j < stop; j++) {
      if (levelOf(tops[j].node) !== level + 1) continue;
      const o = parseOptionHead(tops[j].node.textContent);
      if (o) opts.push({ at: j, ...o });
    }
    if (opts.length < 2) continue;
    let list = -1;
    for (let j = stop - 1; j > opts.at(-1)!.at; j--)
      if (tickList(tops[j].node)) {
        list = j;
        break;
      }
    if (list < 0) continue;
    const ticks = tickList(tops[list].node)!;
    const chooseAt = list - 1 > opts.at(-1)!.at && RE_CHOOSE.test(tops[list - 1].node.textContent) ? list - 1 : -1;
    const bodyEnd = chooseAt >= 0 ? chooseAt : list;
    const next = tops[list + 1];
    const whyAt = list + 1 < stop && next.node.type.name === "paragraph" && RE_WHY.test(next.node.textContent) ? list + 1 : -1;
    const last = whyAt >= 0 ? whyAt : list;
    const block = (k: number): Block => ({ pos: tops[k].pos, size: tops[k].node.nodeSize });
    const options = opts.map((o, k) => {
      const text = tops[o.at].node.textContent;
      const m = /[ \t]*\((?:Claude[ \t]+)?recommend(?:s|ed)\)[ \t]*$/i.exec(text);
      return {
        key: o.key,
        title: o.title,
        recommended: o.recommended,
        head: block(o.at),
        rec: m ? ([m.index, text.length] as [number, number]) : null,
        from: tops[o.at].pos + tops[o.at].node.nodeSize,
        to: tops[k + 1 < opts.length ? opts[k + 1].at : bodyEnd].pos,
      };
    });
    const ticked = ticks.filter((t) => t.checked).map((t) => t.key);
    decisions.push({
      id: `d${decisions.length + 1}`,
      question: h[2].trim() || "Decision",
      chose: ticked.length === 1 && options.some((o) => o.key === ticked[0]) ? ticked[0] : null,
      ticked,
      why: whyAt >= 0 ? tops[whyAt].node.textContent.replace(RE_WHY, "").trim() : "",
      head: block(i),
      introFrom: tops[i].pos + tops[i].node.nodeSize,
      options,
      choose: chooseAt >= 0 ? block(chooseAt) : null,
      list: block(list),
      whyBlock: whyAt >= 0 ? block(whyAt) : null,
      end: tops[last].pos + tops[last].node.nodeSize,
    });
    i = last;
  }
  const found = { decisions };
  cache.set(doc, found);
  return found;
}

/** Choose option `key` (null: open the decision again) by ticking its box
 *  and writing why after the list, as the app's own change: Suggesting
 *  mode leaves it alone. */
export function setChoice(view: EditorView, id: string, key: string | null, why = "") {
  const d = scanDecisions(view.state.doc).decisions.find((x) => x.id === id);
  if (!d) return;
  const { schema } = view.state;
  const tr = view.state.tr;
  // The Why paragraph first: it comes after the list, so the list's positions stay.
  const reason = key && why.trim() ? schema.nodes.paragraph.create(null, schema.text(`Why: ${why.replace(/\s+/g, " ").trim()}`)) : null;
  if (d.whyBlock) {
    if (reason) tr.replaceWith(d.whyBlock.pos, d.whyBlock.pos + d.whyBlock.size, reason);
    else tr.delete(d.whyBlock.pos, d.whyBlock.pos + d.whyBlock.size);
  } else if (reason) tr.insert(d.list.pos + d.list.size, reason);
  const list = view.state.doc.nodeAt(d.list.pos)!;
  list.forEach((item, offset) => {
    const m = /^\s*([A-Za-z])\b/.exec(item.textContent);
    const on = !!m && m[1].toLowerCase() === key;
    if (!!item.attrs.checked !== on) tr.setNodeMarkup(d.list.pos + 1 + offset, null, { ...item.attrs, checked: on });
  });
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
  const close = openOverlay(dialog, { window: { kind: "decision" } });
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
    if (d.chose) {
      head.append(chip("Decided", "done"));
      head.classList.add("decided");
    } else {
      head.append(chip(`${d.options.length} options to choose from`));
      head.append(el("span", "decision-how", d.ticked.length > 1 ? "More than one box is ticked: press Choose on the one you want." : "Read them, then press Choose on the one you want."));
    }
    return head;
  };
}

function optionWidget(d: DecisionInDoc, o: OptionInDoc) {
  return (view: EditorView) => {
    // In the option's heading, at its end: the heading says "Option A: …".
    const head = el("span", "decision-option-head");
    head.contentEditable = "false";
    const letter = o.key.toUpperCase();
    if (o.recommended) head.append(chip("Claude recommends", "recommended"));
    if (d.chose === o.key) head.append(chip("Chosen", "done"));
    else if (d.chose) head.append(chip("Not chosen"));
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
      foot.append(el("span", "decision-hint", "Choose one above, or tick its box in another editor. Claude carries on from your choice."));
      return foot;
    }
    if (!d.why) foot.append(el("span", "decision-why", "No reason given."));
    foot.append(el("span", "decision-spacer"));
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
  const { decisions } = scanDecisions(state.doc);
  if (!decisions.length) return DecorationSet.empty;
  const decos: Decoration[] = [];
  const shown = unfolded(state);
  const blocks = (from: number, to: number, cls: string) =>
    state.doc.nodesBetween(from, to, (n, pos) => {
      if (pos >= from && pos < to) decos.push(Decoration.node(pos, pos + n.nodeSize, { class: cls }));
      return false;
    });
  for (const d of decisions) {
    const open = shown.has(d.id);
    // Each widget's key says everything it shows, so it's made again only when that changes.
    const sig = `${d.id}:${d.chose}:${d.why}:${d.ticked.join("")}`;
    decos.push(widget("decision-head", d.head.pos, headWidget(d), { side: -1, key: `dh:${sig}:${d.options.length}`, ignoreSelection: true }));
    decos.push(Decoration.node(d.head.pos, d.head.pos + d.head.size, { class: "decision-part decision-question" }));
    blocks(d.introFrom, d.options[0].head.pos, "decision-part decision-intro");
    d.options.forEach((o) => {
      const folded = !!d.chose && d.chose !== o.key && !open;
      const cls = `decision-part decision-option${d.chose === o.key ? " chosen" : ""}${d.chose && d.chose !== o.key ? " not-chosen" : ""}${folded ? " folded" : ""}`;
      if (!folded) decos.push(widget("decision-option", o.head.pos + o.head.size - 1, optionWidget(d, o), { side: 1, key: `do:${sig}:${o.key}:${o.recommended}:${o.title}`, ignoreSelection: true }));
      decos.push(Decoration.node(o.head.pos, o.head.pos + o.head.size, { class: `${cls.replace("decision-part ", "")} decision-option-title` }));
      if (o.rec) decos.push(Decoration.inline(o.head.pos + 1 + o.rec[0], o.head.pos + 1 + o.rec[1], { class: "decision-rec" }));
      blocks(o.from, o.to, cls);
    });
    // The list (and "Choose one:"): the buttons stand in for it.
    if (d.choose) decos.push(Decoration.node(d.choose.pos, d.choose.pos + d.choose.size, { class: "decision-list" }));
    decos.push(Decoration.node(d.list.pos, d.list.pos + d.list.size, { class: "decision-list" }));
    if (d.whyBlock) decos.push(Decoration.node(d.whyBlock.pos, d.whyBlock.pos + d.whyBlock.size, { class: "decision-part decision-why-para" }));
    decos.push(widget("decision-foot", d.end, footWidget(d, open), { side: -1, key: `df:${sig}:${open}`, ignoreSelection: true }));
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
