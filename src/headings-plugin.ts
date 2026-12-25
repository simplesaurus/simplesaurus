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
import { CONTENTS_HEADING, CONTENTS_RE, DEFAULT_DEPTH, bare, contentsMark, isContentsList, isNumbered, numberOf, outline, pushedDown, sectionText, slugs, type ListedHeading, type Outline } from "./headings";
import { showMenu } from "./ui";
import { isRemote } from "./collab";
import { INTERNAL, markInternal } from "./meta-blocks";
import { partlyOpen } from "./open-in-pieces";
import { flash } from "./references";
import { markedText } from "./per-block";

const SECTION_TEXT = /^Section\s+(?:\d+(?:\.\d+)*|\?)$/;

interface Scan {
  hs: { level: number; text: string; pos: number; node: PMNode }[];
  title: boolean;
  /** The contents list (headings.ts `isContentsList`), if there is one. */
  contents: Contents | null;
  /** The heading the contents list is right under (-1: none). */
  own: number;
  o: Outline;
  /** The headings' link names as they are now (`o` has them in step). */
  names: string[];
}
/** The document's contents list. */
interface Contents {
  /** Where it starts: its depth line (or the old marker) if it has one, else the list. */
  from: number;
  /** The line above it (headings.ts `contentsMark`), when it has one. */
  mark: { pos: number; size: number } | null;
  /** Whether it is under a heading that reads "Contents". */
  under: boolean;
  /** The list: where it is (where it would go, when there is none yet) and its size. */
  listPos: number;
  listSize: number;
  depth: number;
}
const cache = new WeakMap<PMNode, Scan>();
/** The last document scanned: most changes leave every heading as it was,
 *  and then its numbers and names hold (working them out again for each
 *  heading was most of what a key cost here in a long document). */
let last: Scan | null = null;
const sameHeadings = (a: Scan["hs"], b: Scan["hs"]) => a.length === b.length && a.every((h, i) => h.level === b[i]!.level && h.text === b[i]!.text);

/** A list's items, when every one is nothing but a link to a heading
 *  (with only a list of the same kind under it); null otherwise. */
function listedHeadings(list: PMNode): ListedHeading[] | null {
  const out: ListedHeading[] = [];
  let ok = list.type.name === "bullet_list";
  const walk = (l: PMNode) =>
    l.forEach((item) => {
      item.forEach((kid, _, i) => {
        if (!ok) return;
        const text = kid.type.name === "paragraph" && kid.childCount === 1 && kid.firstChild!.isText ? kid.firstChild! : null;
        const href = String(text?.marks.find((m) => m.type.name === "link")?.attrs.href ?? "");
        if (i === 0 && text && href.startsWith("#")) out.push({ text: text.text!, slug: href.slice(1) });
        else if (i > 0 && kid.type.name === "bullet_list") walk(kid);
        else ok = false;
      });
    });
  if (ok) walk(list);
  return ok && out.length ? out : null;
}

const markOf = (node: PMNode): RegExpExecArray | null => {
  const html = node.type.name === "html" ? node : node.type.name === "paragraph" && node.childCount === 1 && node.firstChild!.type.name === "html" ? node.firstChild! : null;
  return html ? CONTENTS_RE.exec(String(html.attrs.value).trim()) : null;
};

function scan(doc: PMNode, on?: boolean): Scan {
  const hit = on === undefined ? cache.get(doc) : undefined;
  if (hit) return hit;
  const hs: Scan["hs"] = [];
  // The top-level blocks, to look among for the contents list.
  const blocks: { node: PMNode; pos: number; heading: number }[] = [];
  doc.forEach((node, pos) => {
    if (node.type.name === "heading" && node.textContent.trim()) hs.push({ level: Number(node.attrs.level), text: node.textContent, pos, node });
    blocks.push({ node, pos, heading: node.type.name === "heading" && node.textContent.trim() ? hs.length - 1 : -1 });
  });
  let contents: Contents | null = null;
  let own = -1;
  const readsContents = (h: number) => h >= 0 && CONTENTS_HEADING.test(bare(hs[h]!.text).trim());
  // A depth line (or the old marker): the list after it is the contents list.
  const marked = blocks.findIndex((b) => markOf(b.node));
  if (marked >= 0) {
    const b = blocks[marked]!;
    const m = markOf(b.node)!;
    const next = blocks[marked + 1];
    const list = next?.node.type.name === "bullet_list" ? next.node : null;
    own = blocks[marked - 1]?.heading ?? -1;
    contents = { from: b.pos, mark: { pos: b.pos, size: b.node.nodeSize }, under: readsContents(own), listPos: b.pos + b.node.nodeSize, listSize: list?.nodeSize ?? 0, depth: Number(m[1] ?? DEFAULT_DEPTH) };
  } else {
    // Otherwise the first list that is one by what it holds.
    for (const [i, b] of blocks.entries()) {
      if (b.node.type.name !== "bullet_list") continue;
      // The heading it is under: empty paragraphs between them (Enter at
      // the end of the heading makes one) don't part them.
      let before = i - 1;
      while (before >= 0 && blocks[before]!.node.type.name === "paragraph" && !blocks[before]!.node.textContent.trim() && !blocks[before]!.node.firstChild?.isAtom) before--;
      const over = blocks[before]?.heading ?? -1;
      if (!isContentsList(listedHeadings(b.node), readsContents(over), hs.filter((_, j) => j !== over).map((h) => h.text))) continue;
      contents = { from: b.pos, mark: null, under: true, listPos: b.pos, listSize: b.node.nodeSize, depth: DEFAULT_DEPTH };
      own = over;
      break;
    }
  }
  const title = hs[0]?.level === 1;
  const as = last && sameHeadings(last.hs, hs) ? last : null;
  const names = as?.names ?? slugs(hs.map((h) => h.text));
  // (`on` asks for other numbers than the headings' own.)
  if (on !== undefined) return { hs, title, contents, own, names, o: outline(hs, title, on, own) };
  const found: Scan = { hs, title, contents, own, names, o: as?.own === own ? as.o : outline(hs, title, on, own) };
  cache.set(doc, found);
  last = found;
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
  const c = scan(doc).contents;
  return !!c?.listSize && pos >= c.listPos && pos <= c.listPos + c.listSize;
}

/** Does the document number its headings? */
export const headingsNumbered = (doc: PMNode): boolean => scan(doc).o.numbers.some(Boolean);

/** The contents list for a scan, as a node (`depth` levels of headings). */
function listNode(state: EditorState, s: Scan, depth = s.contents?.depth ?? DEFAULT_DEPTH): PMNode | null {
  const { schema } = state;
  const from = s.title ? 1 : 0;
  const top = Math.min(...s.hs.slice(from).map((h) => h.level), 6);
  const items = s.hs
    .map((h, i) => ({ depth: h.level - top, text: s.o.texts[i], slug: s.o.slugs[i], i }))
    .filter((x) => x.i >= from && x.i !== s.own && x.depth < depth);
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

/** The links in a document that go to a place in it ("#a-heading"). */
const headingLinks = markedText((m) => m.type.name === "link" && String(m.attrs.href).startsWith("#"));

/** Everything put in step, in one transaction (null: it already is). */
function inStep(state: EditorState, on?: boolean): Transaction | null {
  // Not while the document is still arriving in pieces: a contents list
  // made now would list only the headings that are in (open-in-pieces.ts).
  if (partlyOpen()) return null;
  const s = scan(state.doc, on);
  if (!s.hs.length) return null;
  const tr = state.tr;
  const before = s.names;
  // The contents list first (it is replaced whole), then links, then the
  // headings' numbers: each from the end of the document back.
  const edits: { from: number; to: number; apply: (from: number, to: number) => void }[] = [];
  let listTo = -1;
  const c = s.contents;
  if (c) {
    const old = c.listSize ? state.doc.nodeAt(c.listPos) : null;
    const want = listNode(state, s);
    listTo = c.listPos + c.listSize;
    if (want ? !old || !old.eq(want) : !!old) {
      edits.push({ from: c.listPos, to: listTo, apply: (a, b) => void (want ? tr.replaceWith(a, b, want) : tr.delete(a, b)) });
    }
    // The line above goes where it says nothing: the list is known by its
    // place (the line every list had before 0.2.1), or there is no list
    // left for a depth to be about.
    if (c.mark && !(want || !c.under ? contentsMark(c.depth, c.under) : null)) edits.push({ from: c.mark.pos, to: c.mark.pos + c.mark.size, apply: (a, b) => void tr.delete(a, b) });
  }
  const index = new Map<string, number>();
  before.forEach((sl, i) => !index.has(sl) && index.set(sl, i));
  s.o.slugs.forEach((sl, i) => !index.has(sl) && index.set(sl, i));
  const listFrom = c ? c.listPos : -1;
  for (const { node, pos, mark: link } of headingLinks(state.doc)) {
    if (pos >= listFrom && pos < listTo) continue;
    const href = String(link.attrs.href);
    let name = href.slice(1);
    try {
      name = decodeURIComponent(name);
    } catch {}
    const i = index.get(name.toLowerCase());
    if (i === undefined) continue;
    const h = s.hs[i];
    const isRef = SECTION_TEXT.test(node.text!) || node.text === bare(h.text) || node.text === h.text;
    const text = isRef ? sectionText(s.o.numbers[i], s.o.texts[i]) : node.text!;
    const to = `#${s.o.slugs[i]}`;
    if (text === node.text && to === href) continue;
    const marks = node.marks.map((m) => (m === link ? m.type.create({ ...m.attrs, href: to }) : m));
    edits.push({ from: pos, to: pos + node.nodeSize, apply: (a, b) => void tr.replaceWith(a, b, state.schema.text(text, marks)) });
  }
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
  if (s.contents) return void view.dispatch(state.tr.setSelection(Selection.near(state.doc.resolve(s.contents.listPos))).scrollIntoView());
  const { schema } = state;
  const $from = state.selection.$from;
  const at = $from.depth ? $from.before(1) : $from.pos;
  const level = Math.min(...s.hs.slice(s.title ? 1 : 0).map((h) => h.level), 6);
  // Its heading and the list as it reads now; the change puts the two in
  // step with the headings (the heading it is under takes no number).
  const list = listNode(state, s);
  if (!list) return;
  view.dispatch(state.tr.insert(at, [schema.nodes.heading.create({ level: level > 5 ? 2 : level }, schema.text("Contents")), list]).scrollIntoView());
}

/** A heading that reads "Contents" in a document with no contents list:
 *  it is offered one (underlined, like a code block typed out as text). */
export function contentsPrompts(doc: PMNode): { from: number; to: number; after: number }[] {
  const s = scan(doc);
  if (s.contents) return [];
  return s.hs
    .filter((h, i) => !(s.title && i === 0) && CONTENTS_HEADING.test(bare(h.text).trim()))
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
  const { state } = view;
  const s = scan(state.doc);
  // (Without the heading it goes under: that one isn't listed.)
  const over = s.hs.findIndex((h) => h.pos + h.node.nodeSize === after);
  const list = listNode(state, { ...s, own: over });
  if (list) view.dispatch(state.tr.insert(after, list).scrollIntoView());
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
      // The contents list isn't typed in: it is made from the headings. A
      // change inside it by hand is refused (one that takes the whole list
      // away, or more, is the person's to make); the app's own changes,
      // another person's and undo go through.
      filterTransaction(tr, state) {
        if (!tr.docChanged || tr.getMeta(INTERNAL) || tr.getMeta("addToHistory") === false || tr.getMeta("history$") || isRemote(tr)) return true;
        const c = scan(state.doc).contents;
        if (!c?.listSize) return true;
        let inside = false;
        tr.steps.forEach((step, i) => {
          const before = tr.mapping.slice(0, i);
          const from = before.map(c.listPos, -1);
          const to = before.map(c.listPos + c.listSize, 1);
          step.getMap().forEach((start, end) => {
            if (start > from && end < to) inside = true;
          });
        });
        return !inside;
      },
      props: {
        // The marker is the app's, like the hidden lines at the end.
        decorations(state) {
          let set = decos.get(state.doc);
          if (set === undefined) {
            const c = scan(state.doc).contents;
            // The contents list in a box: it is made from the headings, not
            // typed (what is typed in it is replaced). Its depth line is hidden.
            const all = c
              ? [
                  ...(c.mark ? [Decoration.node(c.mark.pos, c.mark.pos + c.mark.size, { class: "simplesaurus-meta" })] : []),
                  ...(c.listSize ? [Decoration.node(c.listPos, c.listPos + c.listSize, { class: "contents-box", "data-label": "Contents list · made from the headings", title: "Press a heading to go to it. The list follows the headings: what you type in it is replaced." })] : []),
                ]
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
