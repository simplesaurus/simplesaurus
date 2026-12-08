// The document for a screen reader and for reading: the editor is named,
// each paragraph and drawing is a section with a name, and the keys in
// the registry's KEYS move by structure, enlarge a section and read it
// aloud. What each block is called, what is said for it and whether
// movement stops at it come from the registry, through sections.ts.
import { Plugin, PluginKey, Selection, TextSelection, type EditorState } from "@milkdown/kit/prose/state";
import { Decoration, DecorationSet, type EditorView } from "@milkdown/kit/prose/view";
import type { Node as PMNode } from "@milkdown/kit/prose/model";
import { $prose } from "@milkdown/kit/utils";
import { announce } from "./announce";
import { unregistered, type KeyAction, type Stop } from "./registry";
import { sectionAt, sectionsOf, type Section } from "./sections";
import { enlarge, pointed, watchPointer } from "./read-aloud";
import { analyze, DEF, REF } from "../references";

/** The index of the top-level block the cursor is in. */
const here = (state: EditorState): number => state.selection.$from.index(0);

/** The next (or previous) section from block `from` that is a stop of one
 *  of `kinds` (any stop, when not given). */
export function nextStop(doc: PMNode, from: number, dir: 1 | -1, kinds?: readonly Stop[]): Section | null {
  const all = sectionsOf(doc).filter((s) => s.stop && (!kinds || kinds.includes(s.stop)));
  return (dir === 1 ? all.find((s) => s.index > from) : [...all].reverse().find((s) => s.index < from)) ?? null;
}

/** The headings the block at `index` is under, outermost first. */
export function sectionOf(doc: PMNode, index: number): string[] {
  const path: { level: number; text: string }[] = [];
  for (let i = Math.min(index, doc.childCount - 1); i >= 0; i--) {
    const n = doc.child(i);
    if (n.type.name !== "heading") continue;
    const level = Number(n.attrs.level) || 1;
    if (!path.length || level < path[0]!.level) path.unshift({ level, text: n.textContent.trim() });
    if (level === 1) break;
  }
  return path.map((p) => p.text).filter(Boolean);
}

/** Where the cursor is, in words. */
export function whereInWords(state: EditorState): string {
  const { doc } = state;
  const index = here(state);
  const at = sectionAt(doc, index);
  if (!at) return "The document is empty";
  const under = sectionOf(doc, at.node.type.name === "heading" ? index - 1 : index);
  return [at.name, under.length ? `In ${under.join(", ")}` : "Before the first heading", `Block ${index + 1} of ${doc.childCount}`].join(". ");
}

function go(view: EditorView, pos: number, node: PMNode): void {
  const { doc } = view.state;
  // A code block or drawing has an editor of its own, which would take the
  // keys: the cursor goes just before it. Else into the block's text.
  const sel = node.type.spec.code || !node.content.size ? Selection.near(doc.resolve(pos), -1) : Selection.near(doc.resolve(pos + 1), 1);
  view.dispatch(view.state.tr.setSelection(sel).scrollIntoView());
  view.focus();
  landed.set(view, pos);
}

/** Where movement last put the cursor, when that is beside a block rather
 *  than in it (so the next move goes on from that block). */
const landed = new WeakMap<EditorView, number>();

function from(view: EditorView): number {
  const pos = landed.get(view);
  const { doc, selection } = view.state;
  if (pos !== undefined && pos <= doc.content.size) {
    const $pos = doc.resolve(pos);
    const node = $pos.nodeAfter;
    // Still where it was put: just before that block, or inside it.
    if (node && (selection.from === Selection.near($pos, -1).from || (selection.from > pos && selection.from < pos + node.nodeSize))) return $pos.index(0);
  }
  return here(view.state);
}

function move(view: EditorView, dir: 1 | -1, kinds: readonly Stop[] | undefined, none: string): boolean {
  const hit = nextStop(view.state.doc, from(view), dir, kinds);
  if (!hit) {
    announce(none);
    return true;
  }
  go(view, hit.pos, hit.node);
  announce(hit.name);
  return true;
}

/** From a citation to its entry, or from an entry back to where it is cited. */
function followCitation(view: EditorView): boolean {
  const { $from } = view.state.selection;
  const { defs, refs } = analyze(view.state.doc);
  const beside = [$from.nodeBefore, $from.nodeAfter].find((n) => n?.type.name === REF);
  if (beside) {
    const def = defs.get(beside.attrs.label);
    if (!def) return announce("This citation has no reference entry"), true;
    const node = view.state.doc.nodeAt(def.pos);
    if (!node) return false;
    go(view, def.pos, node);
    announce(sectionAt(view.state.doc, view.state.doc.resolve(def.pos).index(0))?.name ?? "Reference entry");
    return true;
  }
  for (let d = $from.depth; d > 0; d--) {
    const n = $from.node(d);
    if (n.type.name !== DEF) continue;
    const ref = refs.find((r) => r.label === n.attrs.label);
    if (!ref) return announce("Nothing cites this entry"), true;
    const after = ref.pos + (view.state.doc.nodeAt(ref.pos)?.nodeSize ?? 1);
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, after)).scrollIntoView());
    announce(`Back where it is cited. ${whereInWords(view.state)}`);
    return true;
  }
  return false;
}

/** Do one of the registry's key actions. */
export function act(view: EditorView, action: KeyAction): boolean {
  switch (action) {
    case "next-heading":
      return move(view, 1, ["heading"], "No more headings");
    case "previous-heading":
      return move(view, -1, ["heading"], "No heading before this");
    case "next-stop":
      return move(view, 1, undefined, "Nothing more to stop at");
    case "previous-stop":
      return move(view, -1, undefined, "Nothing before this to stop at");
    case "follow-citation":
      return followCitation(view);
    case "enlarge":
    case "read-aloud": {
      // The section under the pointer; from the keyboard alone, the one the cursor is in.
      const index = pointed(view) ?? (view.hasFocus() ? from(view) : null);
      const section = index === null ? null : sectionAt(view.state.doc, index);
      if (section) enlarge(view, section, action === "read-aloud");
      // (Taken either way: Ctrl+R would otherwise load the app again.)
      return true;
    }
  }
}

/** The action a key press asks for (the registry's KEYS, as key events). */
export function actionOf(e: { key: string; altKey: boolean; shiftKey: boolean; ctrlKey: boolean; metaKey: boolean }): KeyAction | null {
  if ((e.ctrlKey || e.metaKey) && !e.altKey && !e.shiftKey) {
    const k = e.key.toLowerCase();
    return k === "r" ? "read-aloud" : k === "e" ? "enlarge" : null;
  }
  if (e.ctrlKey || e.metaKey || !e.altKey) return null;
  if (e.key === "PageDown") return e.shiftKey ? "next-stop" : "next-heading";
  if (e.key === "PageUp") return e.shiftKey ? "previous-stop" : "previous-heading";
  if (e.key === "Enter" && !e.shiftKey) return "follow-citation";
  return null;
}

/** Each paragraph and drawing as a named section (a heading, list or table says what it is by itself). */
function labels(doc: PMNode): DecorationSet {
  const decos: Decoration[] = [];
  for (const s of sectionsOf(doc)) {
    if (s.stop === "diagram") decos.push(Decoration.node(s.pos, s.pos + s.node.nodeSize, { role: "group", "aria-roledescription": "diagram", "aria-label": s.spoken }));
    else if (s.node.type.name === "paragraph" && s.stop === null && s.node.content.size) decos.push(Decoration.node(s.pos, s.pos + s.node.nodeSize, { role: "group", "aria-label": s.name }));
  }
  return DecorationSet.create(doc, decos);
}

export const a11yKey = new PluginKey<DecorationSet>("a11y");

/** `name`: what the document is called, for the editor's own label. */
export const a11y = (name: () => string) =>
  $prose(
    () =>
      new Plugin<DecorationSet>({
        key: a11yKey,
        state: {
          init: (_c, state) => labels(state.doc),
          apply: (tr, set) => (tr.docChanged ? labels(tr.doc) : set),
        },
        props: {
          // (The editor is already role="textbox", as rich text editors are; this names it.)
          attributes: () => ({ "aria-label": `${name() || "Untitled"}, document`, "aria-multiline": "true" }),
          decorations: (state) => a11yKey.getState(state),
        },
        view(view) {
          // A block or mark the registry doesn't know (a feature added without its entry).
          const missing = unregistered(view.state.schema);
          if (missing.length) console.error(`Not in the screen reader registry (src/a11y/registry.ts): ${missing.join(", ")}`);
          // Before the editor, and before a code block's own editor inside it, sees the key;
          // for the whole window, so the pointer can be over a section while the keyboard is elsewhere.
          const onKey = (e: KeyboardEvent) => {
            const action = actionOf(e);
            if (!action) return;
            const mine = action === "enlarge" || action === "read-aloud" ? !document.querySelector(".dialog-overlay") : view.dom.contains(e.target as Node);
            if (!mine || !act(view, action)) return;
            e.preventDefault();
            e.stopPropagation();
          };
          document.addEventListener("keydown", onKey, true);
          const unwatch = watchPointer(view);
          return {
            destroy() {
              document.removeEventListener("keydown", onKey, true);
              unwatch();
            },
          };
        },
      }),
  );
