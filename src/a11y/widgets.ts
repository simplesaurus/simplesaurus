// Everything the app draws into a document that isn't the document's text
// goes through `widget`, which gives it what its entry in the registry says:
// hidden from a screen reader, or a role and a label. The only call to
// ProseMirror's Decoration.widget is here (tests/a11y.law.test.ts).
import { Decoration, type EditorView } from "@milkdown/kit/prose/view";
import { WIDGETS, type WidgetEntry, type WidgetKind } from "./registry";

/** Give a drawn thing what its entry says (kept where it already says more). */
export function dress(kind: WidgetKind, node: Node): Node {
  if (!(node instanceof HTMLElement)) return node;
  const entry: WidgetEntry = WIDGETS[kind];
  node.dataset.drawn = kind;
  if (entry.hidden) node.setAttribute("aria-hidden", "true");
  else {
    if (entry.role && !node.hasAttribute("role")) node.setAttribute("role", entry.role);
    if (entry.label && !node.hasAttribute("aria-label")) node.setAttribute("aria-label", entry.label);
  }
  return node;
}

type Spec = NonNullable<Parameters<typeof Decoration.widget>[2]>;

/** A widget at `pos`, of a kind the registry knows. */
export function widget(kind: WidgetKind, pos: number, toDOM: (view: EditorView, getPos: () => number | undefined) => Node, spec?: Spec): Decoration {
  return Decoration.widget(pos, (view, getPos) => dress(kind, toDOM(view, getPos)), spec);
}
