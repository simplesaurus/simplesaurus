// Numbered headings, references to sections and the contents list in the
// editor (rule and file form: headings.ts). As the document changes, the
// headings' numbers are rewritten by level, every link to a heading follows
// its new name, a reference reads "Section 2.1" (or the heading's words in
// a document that doesn't number its headings), and the contents list under
// its marker is made again. Nothing is stored: the first heading below the
// title says whether the document numbers them.

import { $prose } from "@milkdown/kit/utils";
import { Plugin, PluginKey, Selection, type EditorState, type Transaction } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { CONTENTS_MARK, CONTENTS_RE, bare, isNumbered, numberOf, outline, pushedDown, sectionText, slugs, type Outline } from "./headings";
import { showMenu } from "./ui";
import { isRemote } from "./collab";
import { markInternal } from "./meta-blocks";
import { flash } from "./references";

const DEFAULT_DEPTH = 3;
const SECTION_TEXT = /^Section\s+(?:\d+(?:\.\d+)*|\?)$/;

interface Scan {
  hs: { level: number; text: string; pos: number; node: PMNode }[];
  title: boolean;
  /** The contents marker's node, the heading over it, and its depth. */
  mark: { pos: number; size: number; depth: number; index: number } | null;
  own: number;
  o: Outline;
}
const cache = new WeakMap<PMNode, Scan>();

const markOf = (node: PMNode): RegExpExecArray | null => {
  const html = node.type.name === "html" ? node : node.type.name === "paragraph" && node.childCount === 1 && node.firstChild!.type.name === "html" ? node.firstChild! : null;
  return html ? CONTENTS_RE.exec(String(html.attrs.value).trim()) : null;
};

function scan(doc: PMNode, on?: boolean): Scan {
  const hit = on === undefined ? cache.get(doc) : undefined;
  if (hit) return hit;
  const hs: Scan["hs"] = [];
  let mark: Scan["mark"] = null;
  let own = -1;
  let last: PMNode | null = null;
  doc.forEach((node, pos, index) => {
    if (node.type.name === "heading" && node.textContent.trim()) hs.push({ level: Number(node.attrs.level), text: node.textContent, pos, node });
    else if (!mark) {
      const m = markOf(node);
      if (m) {
        mark = { pos, size: node.nodeSize, depth: Number(m[1] ?? DEFAULT_DEPTH), index };
        if (last && hs.at(-1)?.node === last) own = hs.length - 1;
      }
    }
    last = node;
  });
  const title = hs[0]?.level === 1;
  const found = { hs, title, mark, own, o: outline(hs, title, on, own) };
  if (on === undefined) cache.set(doc, found);
  return found;
}

/** The document's headings below its title, as a reference to each reads. */
export function sectionsOf(doc: PMNode): { label: string; words: string; slug: string; level: number }[] {
  const s = scan(doc);
  return s.hs
    .map((h, i) => ({ label: sectionText(s.o.numbers[i], s.o.texts[i]), words: bare(h.text), slug: s.o.slugs[i], level: h.level, i }))
    .filter((x) => !(s.title && x.i === 0) && x.i !== s.own);
}

/** Where a link to a heading (`#its-name`, as a contents list and a
 *  reference to a section have) leads: the heading's place in the
 *  document, or null when no heading has that name. */
export function headingAt(doc: PMNode, href: string): number | null {
  if (!href.startsWith("#")) return null;
  let name = href.slice(1);
  try {
    name = decodeURIComponent(name);
  } catch {
    /* as written */
  }
  const s = scan(doc);
  const i = s.o.slugs.findIndex((sl) => sl === name.toLowerCase());
  return i < 0 ? null : s.hs[i]!.pos;
}

/** Follow a link to a heading: scroll to it, with the cursor at its
 *  start. Whether there was a heading to go to. */
export function goToHeading(view: EditorView, href: string): boolean {
  const pos = headingAt(view.state.doc, href);
  if (pos === null) return false;
  view.dispatch(view.state.tr.setSelection(Selection.near(view.state.doc.resolve(pos + 1))));
  flash(view, pos);
  return true;
}

/** Is `pos` in the contents list (the list under the contents marker)? */
function inContentsList(doc: PMNode, pos: number): boolean {
  const s = scan(doc);
  if (!s.mark) return false;
  const from = s.mark.pos + s.mark.size;
  const list = doc.nodeAt(from);
  return list?.type.name === "bullet_list" && pos >= from && pos <= from + list.nodeSize;
}

/** Does the document number its headings? */
export const headingsNumbered = (doc: PMNode): boolean => scan(doc).o.numbers.some(Boolean);

/** The contents list for a scan, as a node. */
function listNode(state: EditorState, s: Scan): PMNode | null {
  const { schema } = state;
  const from = s.title ? 1 : 0;
  const top = Math.min(...s.hs.slice(from).map((h) => h.level), 6);
  const items = s.hs
    .map((h, i) => ({ depth: h.level - top, text: s.o.texts[i], slug: s.o.slugs[i], i }))
    .filter((x) => x.i >= from && x.i !== s.own && x.depth < (s.mark?.depth ?? DEFAULT_DEPTH));
  if (!items.length) return null;
  const build = (at: number, depth: number): [PMNode, number] => {
    const lis: PMNode[] = [];
    while (at < items.length && items[at].depth >= depth) {
      const it = items[at++];
      const kids: PMNode[] = [schema.nodes.paragraph.create(null, schema.text(it.text, [schema.marks.link.create({ href: `#${it.slug}` })]))];
      if (at < items.length && items[at].depth > it.depth) {
        const [sub, next] = build(at, items[at].depth);
        kids.push(sub);
        at = next;
      }
      lis.push(schema.nodes.list_item.create({ spread: false }, kids));
      if (at < items.length && items[at].depth < depth) break;
    }
    return [schema.nodes.bullet_list.create({ spread: false }, lis), at];
  };
  return build(0, items[0].depth)[0];
}

/** Everything put in step, in one transaction (null: it already is). */
function inStep(state: EditorState, on?: boolean): Transaction | null {
  const s = scan(state.doc, on);
  if (!s.hs.length) return null;
  const tr = state.tr;
  const before = slugs(s.hs.map((h) => h.text));
  // The contents list first (it is replaced whole), then links, then the
  // headings' numbers: each from the end of the document back.
  const edits: { from: number; to: number; apply: (from: number, to: number) => void }[] = [];
  let listTo = -1;
  if (s.mark) {
    const after = s.mark.pos + s.mark.size;
    const next = state.doc.nodeAt(after);
    const old = next?.type.name === "bullet_list" ? next : null;
    const want = listNode(state, s);
    listTo = after + (old?.nodeSize ?? 0);
    if (want ? !old || !old.eq(want) : !!old) {
      edits.push({ from: after, to: after + (old?.nodeSize ?? 0), apply: (a, b) => void (want ? tr.replaceWith(a, b, want) : tr.delete(a, b)) });
    }
  }
  const index = new Map<string, number>();
  before.forEach((sl, i) => !index.has(sl) && index.set(sl, i));
  s.o.slugs.forEach((sl, i) => !index.has(sl) && index.set(sl, i));
  const listFrom = s.mark ? s.mark.pos + s.mark.size : -1;
  state.doc.descendants((node, pos) => {
    if (!node.isText) return;
    if (pos >= listFrom && pos < listTo) return;
    const link = node.marks.find((m) => m.type.name === "link");
    const href = link ? String(link.attrs.href) : "";
    if (!href.startsWith("#")) return;
    let name = href.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {}
    const i = index.get(name.toLowerCase());
    if (i === undefined) return;
    const h = s.hs[i];
    const isRef = SECTION_TEXT.test(node.text!) || node.text === bare(h.text) || node.text === h.text;
    const text = isRef ? sectionText(s.o.numbers[i], s.o.texts[i]) : node.text!;
    const to = `#${s.o.slugs[i]}`;
    if (text === node.text && to === href) return;
    const marks = node.marks.map((m) => (m === link ? m.type.create({ ...m.attrs, href: to }) : m));
    edits.push({ from: pos, to: pos + node.nodeSize, apply: (a, b) => void tr.replaceWith(a, b, state.schema.text(text, marks)) });
  });
  s.hs.forEach((h, i) => {
    const want = s.o.texts[i];
    if (want === h.text) return;
    const words = bare(h.text);
    const oldLen = h.text.length - words.length;
    const prefix = want.slice(0, want.length - words.length);
    const first = h.node.firstChild;
    // (A number that isn't plain text at the heading's start is left alone.)
    if (oldLen && !(first?.isText && first.text!.length >= oldLen)) return;
    edits.push({ from: h.pos + 1, to: h.pos + 1 + oldLen, apply: (a, b) => void (prefix ? tr.insertText(prefix, a, b) : tr.delete(a, b)) });
  });
  if (!edits.length) return null;
  for (const e of edits.sort((a, b) => b.from - a.from)) e.apply(e.from, e.to);
  return tr;
}

/** Number the document's headings, or take the numbers out. */
export function setHeadingNumbers(view: EditorView, on: boolean) {
  const tr = inStep(view.state, on);
  if (tr) view.dispatch(tr.scrollIntoView());
}

/** A contents list, at the cursor's block (before it), under a heading of
 *  its own. One a document: a second request goes to the first. */
export function insertContents(view: EditorView) {
  const { state } = view;
  const s = scan(state.doc);
  if (s.mark) return void view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(s.mark.pos + s.mark.size))).scrollIntoView());
  const { schema } = state;
  const $from = state.selection.$from;
  const at = $from.depth ? $from.before(1) : $from.pos;
  const level = Math.min(...s.hs.slice(s.title ? 1 : 0).map((h) => h.level), 6);
  const nodes = [schema.nodes.heading.create({ level: level > 5 ? 2 : level }, schema.text("Contents")), schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: CONTENTS_MARK }))];
  view.dispatch(state.tr.insert(at, nodes).scrollIntoView());
}

/** A heading that reads "Contents" in a document with no contents list:
 *  it is offered one (underlined, like a code block typed out as text). */
const PROMPT = /^(?:table of )?contents$/i;
export function contentsPrompts(doc: PMNode): { from: number; to: number; after: number }[] {
  const s = scan(doc);
  if (s.mark) return [];
  return s.hs
    .filter((h, i) => !(s.title && i === 0) && PROMPT.test(bare(h.text).trim()))
    .map((h) => ({ from: h.pos + 1, to: h.pos + h.node.nodeSize - 1, after: h.pos + h.node.nodeSize }));
}

/** A heading with a number, in a document that doesn't number its
 *  headings: the first such is offered the rest (underlined). `many`:
 *  other headings have numbers too (typed by hand, or left behind). */
export function numberPrompt(doc: PMNode): { from: number; to: number; many: boolean } | null {
  const s = scan(doc);
  if (s.o.numbers.some(Boolean)) return null;
  const body = s.hs.filter((_, i) => !(s.title && i === 0) && i !== s.own);
  const numbered = body.filter((h) => numberOf(h.text) !== null && h.node.firstChild?.isText);
  const h = numbered[0];
  if (!h) return null;
  const n = numberOf(h.text)!;
  return { from: h.pos + 1, to: h.pos + 1 + n.length + (h.text[n.length] === "." ? 1 : 0), many: numbered.length > 1 };
}

/** The contents list under the heading that ends at `after`. */
export function addContentsUnder(view: EditorView, after: number) {
  const { schema } = view.state;
  view.dispatch(view.state.tr.insert(after, schema.nodes.paragraph.create(null, schema.nodes.html.create({ value: CONTENTS_MARK }))).scrollIntoView());
}

const decos = new WeakMap<PMNode, DecorationSet | null>();

export const headingsPlugin = $prose(
  () =>
    new Plugin({
      key: new PluginKey("numbered-headings"),
      appendTransaction: (trs, oldState, state) => {
        const old = oldState.doc;
        if (!trs.some((t) => t.docChanged) || trs.some(isRemote)) return null;
        // A heading added above the first of a numbered document joins
        // the numbering (by the file's rule alone it would end it).
        const s = scan(state.doc);
        const body = s.hs.filter((_, i) => !(s.title && i === 0) && i !== s.own).map((h) => h.text);
        // So does one added anywhere else, and a number deleted by hand is
        // written back: while numbered, the numbers are the app's. They
        // go by the menu (Remove heading numbers).
        const tr = inStep(state, headingsNumbered(old) && (isNumbered(body[0]) || pushedDown(body)) ? true : undefined);
        return tr ? markInternal(tr).setMeta("addToHistory", false) : null;
      },
      props: {
        // The marker is the app's, like the hidden lines at the end.
        decorations(state) {
          let set = decos.get(state.doc);
          if (set === undefined) {
            const m = scan(state.doc).mark;
            const all = m
              ? [Decoration.node(m.pos, m.pos + m.size, { class: "simplesaurus-meta" })]
              : contentsPrompts(state.doc).map((p) => Decoration.inline(p.from, p.to, { class: "typed-fence", title: "Click to add a contents list under this heading: links to the headings, kept in step" }));
            const n = numberPrompt(state.doc);
            if (n) all.push(Decoration.inline(n.from, n.to, { class: "typed-fence", title: "Click to number every heading: 1, 1.1, 2, kept right as sections are added and moved" }));
            set = all.length ? DecorationSet.create(state.doc, all) : null;
            decos.set(state.doc, set);
          }
          return set;
        },
        handleClick(view, pos, event) {
          // A link to a heading goes there: at a press in the contents list
          // (its words are written for you, so there is nothing to put the
          // cursor in), and with Ctrl or ⌘ held anywhere else.
          const href = (event.target as Element | null)?.closest?.("a")?.getAttribute("href") ?? "";
          if (href.startsWith("#") && (event.ctrlKey || event.metaKey || inContentsList(view.state.doc, pos)) && goToHeading(view, href)) {
            event.preventDefault();
            return true;
          }
          if (!view.editable || !(event.target as Element | null)?.closest?.(".typed-fence")) return false;
          const n = numberPrompt(view.state.doc);
          if (n && pos >= n.from && pos <= n.to) {
            showMenu({ kind: "context" }, { x: event.clientX, y: event.clientY }, [
              { label: "Number all headings", hint: "1, 1.1, 2: kept in step", run: () => (setHeadingNumbers(view, true), view.focus()) },
              ...(n.many ? [{ label: "Remove heading numbers", run: () => (setHeadingNumbers(view, false), view.focus()) }] : []),
            ]);
            return true;
          }
          const p = contentsPrompts(view.state.doc).find((x) => pos >= x.from && pos <= x.to);
          if (!p) return false;
          showMenu({ kind: "context" }, { x: event.clientX, y: event.clientY }, [
            {
              label: "Add a contents list here",
              hint: "kept in step with the headings",
              run: () => {
                // Found again: the document may have changed while the menu was open.
                const now = contentsPrompts(view.state.doc).find((x) => x.from === p.from);
                if (now) addContentsUnder(view, now.after);
                view.focus();
              },
            },
          ]);
          return true;
        },
      },
    }),
);
