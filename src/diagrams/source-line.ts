// A diagram kept with its source in view: one code block in its kind's
// language, its drawing, a "── source ──" line, then its source, so the
// file shows both in any editor, with nothing hidden:
//
//   ```flow
//   ┌─────────┐
//   │ Request │
//   └─────────┘
//   ── source ──
//   Request -> Cache hit?
//   ```
//
// For the diagrams whose drawing can't be read back (flowcharts, state
// machines: chart-file.ts), and for add-ons' blocks (addons/file-form.ts).
// A block with no source line is all drawing (a chart, a tree…), or for an
// add-on all source, not drawn yet.

export const SOURCE_LINE = "── source ──";

/** A block's text → its drawing (null: no source line) and its source. */
export function splitBlock(text: string): { art: string | null; source: string } {
  const lines = text.split("\n");
  const at = lines.indexOf(SOURCE_LINE);
  if (at < 0) return { art: null, source: text.replace(/\n+$/, "") };
  return { art: lines.slice(0, at).join("\n"), source: lines.slice(at + 1).join("\n").replace(/\n+$/, "") };
}

/** A block's text: its drawing, the source line, its source. */
export function blockText(art: string, source: string): string {
  return `${art}\n${SOURCE_LINE}\n${source.replace(/\n+$/, "")}`;
}

/** Does a block's text have a source line? */
export const hasSourceLine = (text: string) => text.split("\n").includes(SOURCE_LINE);
