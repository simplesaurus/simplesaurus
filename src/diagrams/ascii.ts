// Diagrams in plain characters, for exports read where the code font has no
// box-drawing characters (Confluence, some Jira and email clients). There the
// browser takes ─ │ ┌ ▶ from another font whose characters are a different
// width, so a line with many of them ends short and the columns after it
// don't line up. . ' - | > are in every code font, at its own width.
//
// Each character becomes one character, so every column stays where it was.
// Shared by the app's Export window and `simplesaurus export --ascii`.

import { MARKS } from "./marks";

const PLAIN: Record<string, string> = {
  "─": "-", "│": "|", "╌": ".", "┈": ".",
  // Corners rounded: . at the top, ' at the bottom. A line that meets or
  // crosses an upright one leaves it upright, so arrows just touch their
  // lifelines; one that leaves a box's edge downwards (┬) or reaches it from
  // above (┴) shows as a corner of the edge.
  "┌": ".", "┐": ".", "└": "'", "┘": "'", "┬": ".", "┴": "'", "├": "|", "┤": "|", "┼": "|",
  "▶": ">", "◀": "<", "▼": "v", "▲": "^",
  // Bar charts: a full block, and part of one (an eighth to seven eighths);
  // under half a block is left out.
  "█": "#", "▉": "#", "▊": "#", "▋": "#", "▌": "#", "▍": " ", "▎": " ", "▏": " ",
  // Progress bars' track, and the shades of heatmaps and stacked bars,
  // lightest to darkest: ░ ▒ ▓ █ as - + = #, and ▞ as /.
  "░": "-", "▒": "+", "▓": "=", "▞": "/",
  // Line charts' and timelines' markers.
  "●": "*", "○": "o", "◆": "+", "◇": "o", "■": "#", "✕": "x", "◉": "@",
  // Line charts' lines: light, heavy, double and dashed, with rounded turns.
  "·": ".", "╭": ".", "╮": ".", "╰": "'", "╯": "'", "╎": ":",
  "━": "-", "┃": "|", "┏": ".", "┓": ".", "┗": "'", "┛": "'",
  "═": "=", "║": "|", "╔": ".", "╗": ".", "╚": "'", "╝": "'",
  // Where a single line meets a double border.
  "╤": ".", "╧": "'", "╟": "|", "╢": "|",
  // Before and after: the arrow between them, and − for a line taken away.
  "→": ">", "−": "-",
  // Lanes' time ticks.
  "┆": ":",
  // Status marks (marks.ts): ✓ ✗ ◌ ! ▶ ·.
  ...Object.fromEntries(MARKS.map((m) => [m.glyph, m.plain])),
};

const DRAWING = new RegExp(`[${Object.keys(PLAIN).join("")}]`, "g");

/** Diagram art with its drawing characters in plain ones, one for one.
 *  Text in it (labels, accents, CJK) is left as it is. */
export const plainArt = (art: string): string => art.replace(DRAWING, (c) => PLAIN[c]);

/** Markdown with the art of each plain code block (```text, or no language:
 *  diagrams and trees) in plain characters. Other code is left alone. */
export function plainDiagrams(md: string): string {
  // Line by line, so a closing fence is never read as an opening one.
  let fence: string | null = null;
  let plain = false;
  return md
    .split("\n")
    .map((line) => {
      if (fence === null) {
        const m = /^ {0,3}(`{3,}|~{3,})[ \t]*(\S*)/.exec(line);
        if (m) [fence, plain] = [m[1], m[2] === "" || m[2] === "text"];
        return line;
      }
      if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \t]*$`).test(line)) return (fence = null), line;
      return plain ? plainArt(line).trimEnd() : line;
    })
    .join("\n");
}
