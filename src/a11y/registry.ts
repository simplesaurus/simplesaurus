// How every part of a document reaches someone using a screen reader: one
// entry for each kind of block and inline thing the editor's documents are
// made of (NODES), each kind of formatting (MARKS), and each thing the app
// draws into a document that isn't the document's own text (WIDGETS).
//
// A new block, mark or widget needs an entry here before it can ship:
// tests/a11y.law.test.ts fails on a schema name without one, and on a
// widget drawn without going through `widget` (widgets.ts), whose kind must
// be a key of WIDGETS. The editor says so too when it starts (plugin.ts).
// What an entry decides is used everywhere at once: movement by structure,
// "where am I", the labels put on the page, and what is hidden.
import type { Node as PMNode } from "@milkdown/kit/prose/model";

/** The kinds of block movement by structure stops at. */
export type Stop = "heading" | "list" | "quote" | "code" | "diagram" | "picture" | "table" | "maths" | "rule" | "footnote";

export interface NodeEntry {
  /** How it is read: by its own element ("native": a heading, a list, a
   *  table), by a label this app puts on it ("labelled"), or only as part
   *  of the block it is in ("part": a row, a list item, text). */
  reads: "native" | "labelled" | "part";
  /** As a top-level block: what it is in words ("Heading level 2: Backups"). */
  says?: (node: PMNode) => string;
  /** As a top-level block: what is said when it is read aloud (its text, when not given). */
  spoken?: (node: PMNode) => string;
  /** As a top-level block: the stop it is for movement by structure, if any. */
  stop?: (node: PMNode) => Stop | null;
  /** For "labelled": the label, or null for a node that needs none. */
  label?: (node: PMNode) => { label: string; roledescription?: string } | null;
}

const BOX_DRAWING = /[─-╿]/;
const clip = (text: string, most = 80) => {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > most ? `${t.slice(0, most - 1).trimEnd()}…` : t;
};
const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The words in a drawing, in reading order, without its lines and arrows:
 *  what a diagram or chart holds, for someone who can't see how it is laid out. */
export function wordsOfDrawing(art: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const line of art.split("\n")) {
    for (const run of line.split(/[^\p{L}\p{N}%.,:'’()/&+\- ]+|\s{2,}/u)) {
      const w = run.replace(/^[\s\-.,:]+|[\s\-.,:]+$/g, "");
      if (!/[\p{L}\p{N}]/u.test(w) || seen.has(w)) continue;
      seen.add(w);
      out.push(w);
    }
  }
  return out;
}

/** A drawing in words: "Diagram with 4 labels: Client, Server, …". */
export function drawingInWords(art: string): string {
  const words = wordsOfDrawing(art);
  if (!words.length) return "Diagram";
  const shown = words.slice(0, 12).join(", ");
  return `Diagram with ${count(words.length, "label")}: ${shown}${words.length > 12 ? ", and more" : ""}`;
}

const isDrawing = (node: PMNode) => BOX_DRAWING.test(node.textContent);
/** (A block's words are worked out once: its node is the same object until it changes.) */
const worded = new WeakMap<PMNode, string>();
const drawingOf = (node: PMNode) => worded.get(node) ?? (worded.set(node, drawingInWords(node.textContent)), worded.get(node)!);
/** A paragraph holding only pictures. */
const pictureOnly = (node: PMNode) => {
  let pictures = 0;
  node.forEach((c) => c.type.name === "image" && pictures++);
  return pictures > 0 && !node.textContent.trim();
};
const altOf = (node: PMNode): string => {
  let alt = "";
  node.descendants((c) => {
    if (!alt && c.type.name === "image") alt = String(c.attrs.alt || c.attrs.title || "");
  });
  return alt;
};
const part: NodeEntry = { reads: "part" };
/** A list aloud: its items, each a sentence. */
const items = (node: PMNode): string => {
  const out: string[] = [];
  node.forEach((item) => out.push(item.textContent.trim().replace(/([^.!?])$/, "$1.")));
  return out.join(" ");
};
/** A table aloud: each row as "heading: cell" pairs, so a cell is never heard without what it is. */
const tableAloud = (node: PMNode): string => {
  const heads: string[] = [];
  node.firstChild?.forEach((c) => heads.push(c.textContent.trim()));
  const rows: string[] = [];
  node.forEach((row, _o, i) => {
    if (i === 0) return;
    const cells: string[] = [];
    row.forEach((c, _p, j) => cells.push(`${heads[j] ? `${heads[j]}: ` : ""}${c.textContent.trim() || "empty"}`));
    rows.push(`Row ${i}. ${cells.join(", ")}.`);
  });
  return `Table with ${count(heads.length, "column")}: ${heads.join(", ")}. ${rows.join(" ")}`;
};

export const NODES: Record<string, NodeEntry> = {
  doc: part,
  text: part,
  hardbreak: part,
  paragraph: {
    reads: "native",
    says: (n) => (pictureOnly(n) ? `Picture${altOf(n) ? `: ${clip(altOf(n))}` : ", not described"}` : n.textContent.trim() ? `Paragraph: ${clip(n.textContent)}` : "Empty paragraph"),
    stop: (n) => (pictureOnly(n) ? "picture" : null),
  },
  heading: { reads: "native", says: (n) => `Heading level ${Number(n.attrs.level) || 1}: ${clip(n.textContent) || "empty"}`, stop: () => "heading" },
  blockquote: { reads: "native", says: (n) => `Quote: ${clip(n.textContent)}`, stop: () => "quote" },
  code_block: {
    // A drawing is letters among box-drawing characters, which read aloud as noise: it is labelled with its words.
    reads: "labelled",
    says: (n) => (isDrawing(n) ? drawingOf(n) : `Code${n.attrs.language ? ` in ${String(n.attrs.language)}` : ""}, ${count(n.textContent.split("\n").length, "line")}`),
    stop: (n) => (isDrawing(n) ? "diagram" : "code"),
    label: (n) => (isDrawing(n) ? { label: drawingOf(n), roledescription: "diagram" } : null),
  },
  hr: { reads: "native", says: () => "Dividing line", spoken: () => "Dividing line.", stop: () => "rule" },
  image: part,
  "image-block": { reads: "native", says: (n) => `Picture${n.attrs.caption || n.attrs.alt ? `: ${clip(String(n.attrs.caption || n.attrs.alt))}` : ", not described"}`, stop: () => "picture" },
  bullet_list: { reads: "native", spoken: items, says: (n) => `List, ${count(n.childCount, "item")}: ${clip(n.firstChild?.textContent ?? "", 50)}`, stop: () => "list" },
  ordered_list: { reads: "native", spoken: items, says: (n) => `Numbered list, ${count(n.childCount, "item")}: ${clip(n.firstChild?.textContent ?? "", 50)}`, stop: () => "list" },
  list_item: part,
  html: { reads: "part", says: () => "Hidden details of the file" },
  table: {
    reads: "native",
    says: (n) => `Table, ${count(n.childCount, "row")}, ${count(n.firstChild?.childCount ?? 0, "column")}: ${clip(n.firstChild?.textBetween(0, n.firstChild.content.size, ", ") ?? "", 60)}`,
    spoken: tableAloud,
    stop: () => "table",
  },
  table_header_row: part,
  table_row: part,
  table_header: part,
  table_cell: part,
  footnote_definition: { reads: "native", says: (n) => `Reference entry: ${clip(n.textContent)}`, stop: () => "footnote" },
  footnote_reference: part,
  math_block: { reads: "labelled", spoken: (n) => `Maths: ${n.textContent || String(n.attrs.value ?? "")}`, says: (n) => `Maths: ${clip(n.textContent || String(n.attrs.value ?? ""))}`, stop: () => "maths" },
};

/** Formatting: every mark is an element that says what it is, or changes
 *  nothing about how the words are read. `why` is for the one reading this. */
export const MARKS: Record<string, { reads: "native" | "plain"; why: string }> = {
  emphasis: { reads: "native", why: "<em>" },
  strong: { reads: "native", why: "<strong>" },
  inlineCode: { reads: "native", why: "<code>" },
  link: { reads: "native", why: "<a href>" },
  strike_through: { reads: "native", why: "<del>" },
  highlight: { reads: "native", why: "<mark>" },
  suggest_add: { reads: "native", why: "<ins>: a suggested insertion" },
  suggest_del: { reads: "native", why: "<del>: a suggested deletion" },
  note: { reads: "plain", why: "the note's words are in the margin's list, which is reached with Tab" },
  cite_narrative: { reads: "plain", why: "the author's name, as written" },
  figure_ref: { reads: "plain", why: "the words \"Figure 2\", as shown" },
  escaped_dollar: { reads: "plain", why: "a dollar sign, as written" },
};

/** What the app draws into a document besides its text. Hidden: it only
 *  repeats, for the eye, what is said another way. Shown: its own elements
 *  (buttons with words, pictures with a description) say what it is; a
 *  role and label here are put on it when it has none. */
export type WidgetEntry = { hidden: true; why: string } | { hidden: false; role?: string; label?: string; why: string };

export const WIDGETS = {
  "agent-cursor": { hidden: true, why: "a coloured mark where an agent is writing: its words are read as text once written" },
  "archive-section": { hidden: false, role: "group", label: "Archived copies of this document's links", why: "a list of links with their words" },
  "archived-mark": { hidden: false, why: "a button labelled \"Open archived copy\"" },
  "maths-preview": { hidden: false, why: "role=math with the TeX as its label (maths.ts)" },
  "properties-hint": { hidden: false, role: "note", why: "a line of words" },
  "selection-ink": { hidden: true, why: "the drawn selection: the real one is the browser's" },
  "page-break": { hidden: false, role: "separator", why: "labelled \"End of page N\" (pagination.ts)" },
  "page-gaps": { hidden: true, why: "the gaps between pages, drawn inside code" },
  "embedded-picture": { hidden: false, why: "an <img> whose description is the embed's name" },
  "citation-tools": { hidden: false, why: "buttons labelled \"Edit citation\" and \"Open source beside the document\"" },
  "decision-head": { hidden: false, role: "group", label: "Decision", why: "buttons with words" },
  "decision-option": { hidden: false, why: "a Choose button with the option's title" },
  "decision-foot": { hidden: false, why: "buttons with words" },
  "word-ending": { hidden: true, why: "a suggested ending in grey: read aloud it would sound typed" },
  "mark-exit-hint": { hidden: true, why: "an arrow showing that → leaves the formatting" },
  "stale-review": { hidden: false, role: "note", why: "a line of words with buttons" },
  "diagram-bar": { hidden: false, role: "toolbar", label: "Diagram", why: "buttons with labels" },
  "addon-diagram": { hidden: false, role: "group", label: "Add-on drawing", why: "an add-on's drawing with its bar of labelled buttons; the block's text drawing stays in the document" },
} as const satisfies Record<string, WidgetEntry>;

export type WidgetKind = keyof typeof WIDGETS;

/** The keys this app adds for getting about without the mouse. A screen
 *  reader's own commands (its list of headings, its keys for the next
 *  heading or table) work on the document as on a web page, because every
 *  block is the ordinary element for what it is; these are for when the
 *  cursor is in the text. One table: the editor's key handling
 *  (plugin.ts, regions.ts) and the guide's list both follow it. */
export const KEYS = [
  { keys: "F6 / Shift+F6", does: "next-region", says: "Next or previous part of the window: the toolbar, the document, a panel beside it" },
  { keys: "Alt+PageDown / Alt+PageUp", does: "next-heading", says: "Next or previous heading" },
  { keys: "Alt+Shift+PageDown / Alt+Shift+PageUp", does: "next-stop", says: "Next or previous heading, list, table, picture, diagram, code, maths or quote" },
  { keys: "Alt+Enter", does: "follow-citation", says: "From a citation to its reference entry, and back" },
  { keys: "Ctrl+E", does: "enlarge", says: "Show what is under the pointer enlarged (a paragraph, table, diagram, button or field), until the pointer leaves it" },
  { keys: "Ctrl+R", does: "read-aloud", says: "Read it aloud, enlarged, marking each word as it is said; again or Esc to stop" },
] as const;

export type KeyAction = "next-heading" | "previous-heading" | "next-stop" | "previous-stop" | "follow-citation" | "enlarge" | "read-aloud";

/** A top-level block in words. Anything without an entry is still read, as text. */
export function describe(node: PMNode): string {
  return NODES[node.type.name]?.says?.(node) ?? clip(node.textContent) ?? node.type.name;
}

/** The stop a top-level block is, if any. */
export function stopOf(node: PMNode): Stop | null {
  return NODES[node.type.name]?.stop?.(node) ?? null;
}

/** The schema's names that have no entry (none, in a finished app). */
export function unregistered(schema: { nodes: object; marks: object }): string[] {
  return [...Object.keys(schema.nodes).filter((n) => !(n in NODES)).map((n) => `node ${n}`), ...Object.keys(schema.marks).filter((m) => !(m in MARKS)).map((m) => `mark ${m}`)];
}
