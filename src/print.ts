// HTML and PDF documents for export, in styles modelled on the
// documents they imitate:
//
//   Simplesaurus  a modern technical document (AWS whitepapers, GOV.UK guidance)
//   School     a school assignment: Arial 12 pt, 1.5 line spacing, 1 inch
//              margins, the title in the header and page numbers
//   Report     a consulting or agency report (McKinsey Global Institute,
//              BIT/UKRI): a cover, strong coloured section heads, a footer
//              with the title and page number
//   Book       a novel: a 6 × 9 in page with facing pages, a title page,
//              each chapter on a new page with a drop cap, justified
//              hyphenated text, indented paragraphs, italic running heads
//   Compact    a dense technical reference: small type, tinted table heads,
//              a header and footer on every page
//
// and three that look like a new document in the program a reader expects
// (for a writer who would rather not stand out): Like Word, Like Google
// Docs and Like LaTeX. Their numbers are those programs' own defaults.
//
// For PDF, the document lays out its own pages (the script at the end): every
// page is an element of the paper's exact size with its header and footer,
// and content is placed page by page: a heading never ends a page, tables
// break between rows (repeating their header row), lists between items, code
// between lines and paragraphs between lines (never leaving one line alone).
// This doesn't depend on the browser's support for printed page numbers
// (WebKit, which the app prints with, has none), and the preview shows the
// exact pages.

import { slugs } from "./headings";
import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { withoutFrontMatter } from "./format/meta";
import { mathHtml, mathSyntax } from "./format/maths";
import { cssLeading, fontById, type FontId, type TextSettings } from "./text-settings";
import { noteKeys } from "./citestyle";
import { EXPORT_MONO, familiesIn, type ExportFamily } from "./export-fonts";
import { inkSvg } from "./diagrams/ink";
import { splitBlock } from "./diagrams/source-line";
import { drawingSvg, type DiagramTheme } from "./diagrams/vector";

export type PresetId = "simplesaurus" | "school" | "report" | "book" | "compact" | "word" | "docs" | "latex";

export interface PaperSpec {
  /** In millimetres. */
  width: number;
  height: number;
  name: string;
  /** Facing pages: inner and outer margins swap between left and right pages. */
  mirrored?: boolean;
}

interface Preset {
  id: PresetId;
  name: string;
  hint: string;
  /** Margins in mm: top, bottom, inner (left on right-hand pages), outer. */
  margins: [number, number, number, number];
  /** "cover": the title (and the details under it) on a page of its own. */
  opening: "cover" | "inline" | "book";
  /** Header and footer, with {title} {section} {page} {pages} {date};
   *  "|" separates left, centre and right. Book pages use verso/recto. */
  head?: string;
  foot?: string;
  versoHead?: string;
  rectoHead?: string;
  /** Running heads and feet are left off the opening page. */
  plainFirst?: boolean;
  /** Each level-2 heading starts a new page, as a chapter does, with no
   *  running head on its first page. */
  chapters?: boolean;
  /** The font a Word file of this style is set in: the nearest of the
   *  fonts Word has (TEXT_FONTS). */
  word: FontId;
  css: string;
}

// Each list names a font the page carries with it (export-fonts.ts), so the
// page is the same on every computer: Inter, Arimo (Arial's widths), Tinos
// (Times New Roman's), Source Serif 4 and, for code and drawings, Cascadia
// Mono (every box-drawing character, joined at a drawing's line height).
const MONO = `"Cascadia Mono", "DejaVu Sans Mono", "SF Mono", Menlo, Consolas, monospace`;
const SANS = `Inter, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Liberation Sans", sans-serif`;
const SERIF_TIMES = `"Times New Roman", "Liberation Serif", Tinos, "Nimbus Roman", "TeX Gyre Termes", Times, serif`;
const ARIAL = `Arial, "Liberation Sans", Arimo, Helvetica, sans-serif`;
const SERIF_BOOK = `"Source Serif 4", "ETBembo", "Palatino Linotype", Palatino, "TeX Gyre Pagella", "URW Palladio L", "Book Antiqua", Georgia, serif`;

/** What every style shares: structure, code, tables, figures, references. */
const BASE = `
  *, *::before, *::after { box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { margin: 0; color: var(--text); font-family: var(--font); font-size: var(--size); line-height: var(--leading); font-kerning: normal; text-rendering: optimizeLegibility; }
  .doc { max-width: var(--measure); margin: 0 auto; padding: 56px 28px 80px; }
  h1, h2, h3, h4, h5, h6 { break-after: avoid; page-break-after: avoid; }
  p { margin: 0 0 var(--para-gap); orphans: 2; widows: 2; }
  ul, ol { margin: 0 0 var(--para-gap); padding-left: 1.4em; }
  li { margin: 0.2em 0; }
  li > p { margin: 0; }
  a { color: var(--link); text-decoration-thickness: 0.06em; text-underline-offset: 0.15em; }
  a.cite { text-decoration: none; }
  img { display: block; max-width: 100%; max-height: var(--max-figure, 100%); width: auto; height: auto; margin: 0.6em auto 0.3em; }
  /* A picture in a line of text stays in its line. */
  img.inline { display: inline; margin: 0; vertical-align: middle; max-height: 2.2em; }
  /* The deepest headings are still headings: never smaller than the text. */
  h5 { font-size: 1em; font-weight: 700; margin: 1em 0 0.3em; }
  h6 { font-size: 1em; font-weight: 600; font-style: italic; margin: 1em 0 0.3em; }
  /* An Obsidian callout (> [!note] Title): a titled box. */
  .callout { margin: 0 0 var(--para-gap); padding: 0.55em 0.9em; border-left: 3px solid var(--link); background: var(--code-bg); break-inside: avoid; }
  .callout > :last-child { margin-bottom: 0; }
  .callout p { text-indent: 0; }
  p.callout-title { font-weight: 700; margin: 0 0 0.25em; }
  .callout-warning, .callout-caution, .callout-attention, .callout-danger, .callout-error, .callout-failure, .callout-bug { border-left-color: #b45309; }
  pre { margin: 0 0 var(--para-gap); padding: 0.75em 0.9em; overflow: hidden; white-space: pre; line-height: 1.3; font-size: 0.8em; background: var(--code-bg); border-radius: var(--code-radius, 3px); }
  code { font-family: var(--mono, ${MONO}); font-size: 0.88em; }
  pre code { font-size: 1em; }
  :not(pre) > code { background: var(--code-bg); padding: 0.05em 0.3em; border-radius: 3px; }
  /* (break-word, not anywhere: a column is as wide as its longest word
     of code while the table has the room, and the word breaks only when
     it hasn't.) */
  td code, th code { overflow-wrap: break-word; }
  /* Nothing wider than the text: a long link or word breaks rather than run off the page. */
  body { overflow-wrap: break-word; }
  /* A cell's long word breaks only when the table has been made as small
     as it may be and still doesn't fit ("tight", set by the page's script):
     otherwise columns are as wide as their longest word, and a heading
     such as "Quarter" is never cut in two. */
  th, td { overflow-wrap: break-word; }
  table.tight th, table.tight td { overflow-wrap: anywhere; }
  blockquote { margin: 0 0 var(--para-gap); }
  hr { border: 0; border-top: 1px solid var(--rule); margin: 1.4em 0; }
  table { width: 100%; border-collapse: collapse; margin: 0.4em 0 var(--para-gap); font-size: var(--table-size, 0.92em); line-height: 1.35; font-variant-numeric: tabular-nums; }
  th, td { padding: 0.45em 0.6em; vertical-align: top; }
  /* A column's alignment is the Markdown's (:--, :-:, --:); left without one. */
  th:not([align]), td:not([align]) { text-align: left; }
  mark { background: #fff1a8; color: inherit; padding: 0 0.1em; }
  /* A drawing in box characters: its lines close up so they join. */
  pre.diagram { line-height: 1.2; }
  /* One redrawn as shapes (diagrams/vector.ts): a picture, in the text's font. */
  pre.diagram.drawn { background: none; padding: 0; border: 0; line-height: 0; font-family: var(--font); font-size: 0.9em; }
  pre.diagram.drawn svg { display: block; max-width: 100%; height: auto; margin: 0 auto; }
  pre.diagram.drawn { margin: 0.9em 0 1.1em; }
  .figure > pre.diagram.drawn { margin-bottom: 0.5em; }
  /* A task list: a box in place of the bullet. */
  li.task-list-item { list-style: none; }
  /* The rest of an item that began on the page before. */
  li.continued { list-style: none; }
  /* Drawn, not a character: the box characters come out of whatever font
     the reader's computer has for them, and look like it. */
  .task-box { display: inline-block; position: relative; width: 0.82em; height: 0.82em; margin: 0 0.58em 0 -1.4em; vertical-align: -0.07em; border: 0.09em solid currentColor; border-radius: 0.14em; opacity: 0.85; }
  .task-box.done::after { content: ""; position: absolute; left: 0.2em; top: 0; width: 0.22em; height: 0.46em; border: solid currentColor; border-width: 0 0.12em 0.12em 0; transform: rotate(45deg); }
  /* A figure's caption ("Figure 2. …"), right under its picture. */
  p.figure-caption { font-size: 0.88em; color: var(--muted); margin-top: -0.2em; margin-bottom: 1.2em; }
  p.figure-caption > em:first-child { font-style: normal; font-weight: 600; color: var(--text); }
  /* (The list is smaller, not its heading: References is a section like
     any other, and like Notes above it.) */
  .footnotes { margin-top: 2em; }
  .footnotes ol { font-size: var(--ref-size, 0.9em); }
  /* A note's number doesn't push its line away from the one above. */
  sup, sub { line-height: 0; }
  .footnotes li { margin: 0 0 0.55em; }
  .footnotes li p { margin: 0; }
  [data-footnote-backref] { display: none; }
  /* The writer's own notes, apart from the sources (author-date styles). */
  ol.notes { font-size: var(--ref-size, 0.9em); padding-left: 2.2em; }
  ol.notes li { margin: 0 0 0.4em; }
  ol.notes li p { margin: 0; text-indent: 0; }
  a.note-ref { text-decoration: none; }
  /* The lines of details under the title (author, date): close together. */
  p.detail { text-indent: 0; margin-bottom: 0.15em; }
  p.detail + p:not(.detail) { margin-top: 1em; }
  /* The rest of a paragraph split across pages: not a new paragraph. */
  p.continued { text-indent: 0 !important; }
  .sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
  /* References in author-date styles: alphabetical, hanging indent, no numbers. */
  .footnotes.author-date ol { list-style: none; padding-left: 0; }
  .footnotes.author-date li { padding-left: 2em; text-indent: -2em; }
  .footnotes.numbered ol { padding-left: 2.2em; }
`;

/* MEASURE. A line of text holds 45 to 90 characters, about 70 at best:
   longer, and the eye loses its place coming back to the next line. On
   paper the side margins set it (text width / (size × 0.53) for Inter,
   × 0.5 for Arial and Times): the styles below give about 71 (Simplesaurus),
   72 (Report), 75 (School)
   and 103 (Compact: dense on purpose, with narrow margins, so past the
   90 the others keep to) on A4; the three look-alikes have
   their programs' own, or near them (69 to 85). On a web page --measure does,
   in ems for the same reason. Change a style's size and its margins
   together; tests/print.test.ts holds every style to the range. */
export const PRESETS: Preset[] = [
  {
    id: "simplesaurus",
    name: "Simplesaurus",
    hint: "Modern technical document: clean sans-serif, tinted table heads.",
    // (The side margins set the line's length: MEASURE below.)
    margins: [25, 24, 35, 35],
    opening: "inline",
    head: "{title}||",
    foot: "{section}||{page}",
    plainFirst: true,
    word: "arial",
    css: `
  :root { --font: ${SANS}; --size: 10.5pt; --leading: 1.55; --text: #1f2328; --muted: #59636e; --link: #0b5cad; --rule: #d6dbe1; --code-bg: #f3f5f7; --para-gap: 0.7em; --measure: 38em; }
  h1 { font-size: 24pt; line-height: 1.15; font-weight: 700; letter-spacing: -0.01em; margin: 0 0 0.35em; }
  h1 + p, p.detail { color: var(--muted); }
  h2 { font-size: 15pt; font-weight: 700; margin: 1.5em 0 0.45em; padding-bottom: 0.2em; border-bottom: 1px solid var(--rule); }
  h3 { font-size: 12pt; font-weight: 700; margin: 1.2em 0 0.35em; }
  h4 { font-size: 10.5pt; font-weight: 700; margin: 1em 0 0.3em; }
  th { background: #e8eef5; font-weight: 600; border-bottom: 1px solid #c3ccd6; }
  td { border-bottom: 1px solid var(--rule); }
  blockquote { padding: 0.5em 0.9em; border-left: 3px solid #0b5cad; background: #f3f7fb; color: #33404d; }
  .page-head, .page-foot { font-size: 8pt; color: var(--muted); }
  .page-head { border-bottom: 0.5pt solid var(--rule); padding-bottom: 1.5mm; }
`,
  },
  {
    id: "school",
    name: "School",
    hint: "A school assignment: Arial 12 pt, 1.5 lines, 1 inch margins, page numbers.",
    margins: [25.4, 25.4, 25.4, 25.4],
    opening: "inline",
    head: "{title}||",
    foot: "||{page}",
    plainFirst: true,
    word: "arial",
    css: `
  :root { --font: ${ARIAL}; --size: 12pt; --leading: 1.725; --text: #000; --muted: #333; --link: #0b4fa3; --rule: #999; --code-bg: #f3f3f3; --para-gap: 0.6em; --measure: 6.5in; }
  h1 { font-size: 18pt; font-weight: 700; line-height: 1.2; margin: 0 0 0.5em; }
  h2 { font-size: 14pt; font-weight: 700; margin: 1.2em 0 0.3em; }
  h3 { font-size: 12pt; font-weight: 700; margin: 1em 0 0.2em; }
  h4 { font-size: 12pt; font-weight: 700; font-style: italic; margin: 0.8em 0 0.2em; }
  th, td { padding: 0.3em 0.5em; border: 1px solid var(--rule); }
  th { background: #eee; font-weight: 700; }
  blockquote { margin: 0 0 var(--para-gap) 0.5in; }
  .page-head, .page-foot { font-size: 10pt; color: var(--muted); }
`,
  },
  {
    id: "report",
    name: "Report",
    hint: "Consulting-style report: a cover, coloured section heads, title and page in the footer.",
    margins: [22, 24, 34, 34],
    opening: "cover",
    foot: "||{title}   {page}",
    plainFirst: true,
    word: "arial",
    css: `
  :root { --font: ${SANS}; --size: 10.5pt; --leading: 1.55; --text: #1b2430; --muted: #5b6573; --link: #1f4e8c; --rule: #d3d9e0; --code-bg: #f2f4f7; --para-gap: 0.75em; --measure: 39em; --accent: #0d2c54; --accent-2: #2a6ac1; }
  /* The cover (full bleed): a colour field with the title at its foot, the
     details under it, as on McKinsey and BIT covers. */
  .opening { display: flex; flex-direction: column; }
  .opening h1 { flex: 0 0 64%; display: flex; align-items: flex-end; margin: 0; padding: 0 26mm 16mm; background: linear-gradient(160deg, var(--accent) 0%, #163f75 58%, var(--accent-2) 100%); color: #fff; font-size: 34pt; line-height: 1.06; font-weight: 700; letter-spacing: -0.015em; }
  .opening p { margin: 0; padding: 0 26mm; color: var(--muted); font-size: 11pt; line-height: 1.5; }
  .opening p:first-of-type { padding-top: 12mm; }
  .opening p:first-of-type::before { content: ""; display: block; width: 16mm; height: 3px; background: var(--accent-2); margin-bottom: 6mm; }
  .opening p strong { color: var(--text); }
  h1 { font-size: 26pt; line-height: 1.1; font-weight: 700; color: var(--accent); margin: 0 0 0.5em; }
  h2 { font-size: 17pt; line-height: 1.2; font-weight: 700; color: var(--accent); margin: 1.4em 0 0.5em; }
  h2::before { content: ""; display: block; width: 14mm; height: 3px; background: var(--accent-2); margin-bottom: 3mm; }
  h3 { font-size: 11.5pt; font-weight: 700; color: var(--accent); margin: 1.2em 0 0.35em; }
  h4 { font-size: 10pt; font-weight: 700; margin: 1em 0 0.3em; }
  th { background: var(--accent); color: #fff; font-weight: 600; }
  td { border-bottom: 1px solid var(--rule); }
  tr:nth-child(even) td { background: #f5f7fa; }
  blockquote { padding: 0.7em 1em; background: #eef3fa; border-left: 4px solid var(--accent-2); font-size: 10.5pt; }
  .footnotes h2::before { display: none; }
  .page-foot { font-size: 8pt; color: var(--muted); }
  .page-foot b { color: var(--text); }
`,
  },
  {
    id: "book",
    name: "Book",
    hint: "A novel: a title page, chapters on new pages with a drop cap, justified text with indented paragraphs.",
    // Top, bottom, inner (the binding: a little more), outer.
    margins: [18, 20, 19, 15],
    opening: "book",
    chapters: true,
    // The book's title on left-hand pages, the chapter on right-hand ones;
    // the page number centred at the foot.
    versoHead: "|{title}|",
    rectoHead: "|{section}|",
    foot: "|{page}|",
    word: "georgia",
    css: `
  :root { --font: ${SERIF_BOOK}; --size: 11pt; --leading: 1.38; --text: #1a1a1a; --muted: #444; --link: #1a1a1a; --rule: #bbb; --code-bg: transparent; --para-gap: 0; --measure: 540px; }
  body { hyphens: auto; -webkit-hyphens: auto; }
  p, li { text-align: justify; }
  .footnotes, .footnotes p, td, th, p.figure-caption { hyphens: manual; }
  .footnotes, .footnotes p, td:not([align]), th:not([align]), p.figure-caption { text-align: left; }
  /* The title page: the title a third of the way down, the subtitle or
     author under it in italic. */
  h1 { font-size: 24pt; font-weight: 400; line-height: 1.2; text-align: center; letter-spacing: 0.02em; margin: 0 0 0.8em; }
  .page-body.opening { display: flex; flex-direction: column; justify-content: flex-start; padding-top: 28%; text-align: center; }
  .page-body.opening p { font-style: italic; font-size: 12pt; text-align: center; text-indent: 0; margin: 0.3em 0; color: var(--muted); }
  /* A chapter: sunk a quarter of the way down its page, centred, with a
     short rule under it; its first letter dropped, its first words in small caps. */
  h2 { font-size: 15pt; font-weight: 400; line-height: 1.25; text-align: center; margin: 0 0 2.2em; padding-top: 22%; }
  h2::after { content: ""; display: block; width: 2.2em; margin: 0.7em auto 0; border-top: 0.6pt solid #555; }
  .page-body > h2:not(:first-child) { padding-top: 0; margin-top: 2.4em; }
  /* A story without chapters: its first paragraph opens the same way. */
  :is(.opening-page, .blank-page) + .page > .page-body > p:first-child { text-indent: 0; }
  h2 + p::first-letter, .web-opening + p::first-letter, :is(.opening-page, .blank-page) + .page > .page-body > p:first-child::first-letter { float: left; font-size: 2.8em; line-height: 0.8; padding: 0.07em 0.06em 0 0; }
  h2 + p::first-line, .web-opening + p::first-line, :is(.opening-page, .blank-page) + .page > .page-body > p:first-child::first-line { font-variant: small-caps; letter-spacing: 0.04em; }
  /* Not on a paragraph that isn't the start of prose (polish marks them):
     one that starts with code, a number or a label, or is a line long. */
  p.no-drop::first-letter { float: none !important; font-size: inherit !important; line-height: inherit !important; padding: 0 !important; }
  p.no-drop::first-line { font-variant: normal !important; letter-spacing: 0 !important; }
  .opening, .opening * { hyphens: manual; text-align: center; }
  h3 { font-size: 11pt; font-weight: 400; font-style: italic; text-align: center; margin: 1.6em 0 0.6em; }
  h4 { font-size: 11pt; font-weight: 400; font-style: italic; margin: 1em 0 0.2em; }
  /* Paragraphs: indented, no space between; not at the start of a chapter or scene. */
  p { text-indent: 1.1em; }
  h1 + p, h2 + p, h3 + p, h4 + p, hr + p, li p, td p, th p, blockquote p, .footnotes p, p.figure-caption, pre + p, table + p, ul + p, ol + p, blockquote + p, figure + p, .web-opening + p { text-indent: 0; }
  /* A scene break: three spaced asterisks. */
  hr { border: 0; margin: 1.2em 0; text-align: center; line-height: 1; overflow: visible; }
  hr::after { content: "* * *"; color: #444; }
  ul, ol { margin: 0.5em 0; }
  a { text-decoration: none; }
  pre { font-size: 8pt; padding: 0.4em 0; margin: 0.8em 0; text-align: left; }
  :not(pre) > code { background: none; padding: 0; font-size: 0.9em; }
  table { border-top: 0.75pt solid #1a1a1a; border-bottom: 0.75pt solid #1a1a1a; margin: 0.9em auto; font-size: 9.5pt; }
  th { border-bottom: 0.5pt solid #1a1a1a; font-weight: 400; font-style: italic; }
  blockquote { margin: 0.8em 1.6em; font-style: italic; }
  p.figure-caption { font-size: 9pt; text-align: center; }
  p.figure-caption > em:first-child { font-style: normal; }
  .footnotes { font-size: 9pt; }
  .footnotes h2 { font-size: 13pt; }
  .page-head, .page-foot { font-size: 8.5pt; color: #333; }
  .page-head { font-style: italic; }
  .page-head b { font-weight: 400; }
`,
  },
  {
    id: "compact",
    name: "Compact",
    hint: "Dense technical reference: small type, a header and footer on every page.",
    margins: [14, 13, 18, 18],
    opening: "inline",
    head: "{title}||{date}",
    foot: "{section}||{page} of {pages}",
    word: "arial",
    css: `
  :root { --font: ${SANS}; --size: 9pt; --leading: 1.4; --text: #16191d; --muted: #646b74; --link: #0b5cad; --rule: #dfe3e8; --code-bg: #f4f5f7; --para-gap: 0.5em; --measure: 46em; --table-size: 0.95em; }
  h1 { font-size: 17pt; font-weight: 700; line-height: 1.15; margin: 0 0 0.3em; }
  h2 { font-size: 12pt; font-weight: 700; margin: 1.1em 0 0.35em; }
  h3 { font-size: 10pt; font-weight: 700; margin: 0.9em 0 0.25em; }
  h4 { font-size: 9pt; font-weight: 700; margin: 0.8em 0 0.2em; }
  th, td { padding: 0.3em 0.5em; }
  th { background: #dfe9f5; font-weight: 600; }
  td { border-bottom: 1px solid var(--rule); }
  pre { font-size: 7.5pt; padding: 0.5em 0.7em; }
  blockquote { padding: 0.3em 0.7em; border-left: 2px solid #9aa5b1; color: #3c434b; }
  .page-head, .page-foot { font-size: 7pt; color: var(--muted); }
  .page-head { border-bottom: 0.5pt solid var(--rule); padding-bottom: 1mm; }
  .page-foot { border-top: 0.5pt solid var(--rule); padding-top: 1mm; }
`,
  },
  {
    id: "word",
    name: "Like Word",
    hint: "A new Microsoft Word document: Aptos 12 pt, blue headings, 1 inch margins.",
    // Word's Normal template since 2023: Aptos 12 pt, lines 1.16 of single
    // (17 pt apart), 8 pt after a paragraph; Title 28 pt, Heading 1 to 3 at
    // 20, 16 and 14 pt in #0F4761, not bold; links #467886; a table with a
    // rule round every cell. (Read from a document Word made, not from
    // Microsoft's own description: there is none.)
    margins: [25.4, 25.4, 25.4, 25.4],
    opening: "inline",
    word: "aptos",
    css: `
  :root { --font: Aptos, Carlito, Calibri, sans-serif; --size: 12pt; --leading: 1.414; --text: #000; --muted: #000; --link: #467886; --rule: #000; --code-bg: #f2f2f2; --para-gap: 8pt; --measure: 6.27in; --table-size: 1em; }
  h1 { font-size: 28pt; font-weight: 400; line-height: 1.1; letter-spacing: -0.01em; margin: 0 0 4pt; }
  h2 { font-size: 20pt; font-weight: 400; line-height: 1.2; color: #0f4761; margin: 18pt 0 4pt; }
  h3 { font-size: 16pt; font-weight: 400; line-height: 1.2; color: #0f4761; margin: 8pt 0 4pt; }
  h4 { font-size: 14pt; font-weight: 400; line-height: 1.2; color: #0f4761; margin: 8pt 0 4pt; }
  p.detail { margin-bottom: 8pt; }
  ul, ol { padding-left: 0.5in; }
  th, td { border: 0.5pt solid #000; padding: 0 5.4pt; }
  th { font-weight: 700; }
  blockquote { margin-left: 0.5in; margin-right: 0.5in; font-style: italic; color: #404040; text-align: center; }
  p.figure-caption { font-size: 9pt; font-style: italic; color: #0e2841; }
`,
  },
  {
    id: "docs",
    name: "Like Google Docs",
    hint: "A new Google Doc: Arial 11 pt, light headings, 1 inch margins.",
    // Google Docs' named styles: Arial 11 pt at 1.15 lines (14.6 pt apart),
    // no space between paragraphs but the blank line a writer leaves (here
    // one line's worth); Title 26 pt, Heading 1 to 3 at 20, 16 and 14 pt,
    // not bold, Heading 3 in #434343; links #1155cc; a table with a 1 pt
    // black rule round every cell and 5 pt of padding.
    margins: [25.4, 25.4, 25.4, 25.4],
    opening: "inline",
    word: "arial",
    css: `
  :root { --font: ${ARIAL}; --size: 11pt; --leading: 1.322; --text: #000; --muted: #000; --link: #1155cc; --rule: #000; --code-bg: #f3f3f3; --para-gap: 11pt; --measure: 6.27in; --table-size: 1em; --mono: "Roboto Mono", ${MONO}; }
  h1 { font-size: 26pt; font-weight: 400; line-height: 1.15; margin: 0 0 3pt; }
  h2 { font-size: 20pt; font-weight: 400; line-height: 1.15; margin: 20pt 0 6pt; }
  h3 { font-size: 16pt; font-weight: 400; line-height: 1.15; margin: 18pt 0 6pt; }
  h4 { font-size: 14pt; font-weight: 400; line-height: 1.15; color: #434343; margin: 16pt 0 4pt; }
  ul, ol { padding-left: 36pt; }
  th, td { border: 1pt solid #000; padding: 5pt; }
  th { font-weight: 700; }
`,
  },
  {
    id: "latex",
    name: "Like LaTeX",
    hint: "A LaTeX article: Computer Modern 11 pt, justified, numbered at the foot.",
    // LaTeX's article class at 11 pt, with the margins most papers set
    // with the geometry package (about 3 cm) in place of the class's own
    // 44 mm, which left a third of the paper empty and scaled wide diagrams
    // too small to read: lines 13.6 pt apart, paragraphs indented with no space
    // between, justified and hyphenated; the title 20.74 pt and centred
    // with the author and date under it; the abstract smaller and set in;
    // \section 17.28 pt and \subsection 14.4 pt, bold; tables with rules above
    // and below and under the heading row only (booktabs); the page number
    // centred at the foot.
    margins: [28, 30, 31, 31],
    opening: "inline",
    foot: "|{page}|",
    word: "times",
    css: `
  :root { --font: "Latin Modern Roman", "CMU Serif", "Computer Modern", ${SERIF_TIMES}; --mono: "Latin Modern Mono", ${MONO}; --size: 11pt; --leading: 1.2; --text: #000; --muted: #000; --link: #000; --rule: #000; --code-bg: transparent; --para-gap: 0; --measure: 36em; --table-size: 1em; --ref-size: 1em; }
  body { hyphens: auto; -webkit-hyphens: auto; }
  p, li { text-align: justify; }
  p { text-indent: 15pt; }
  h1 + p, h2 + p, h3 + p, h4 + p, li p, td p, th p, blockquote p, .footnotes p, ol.notes p, p.figure-caption, p.detail, pre + p, table + p, ul + p, ol + p, blockquote + p { text-indent: 0; }
  td, th, p.figure-caption, h1, h2, h3, h4, code, a, .footnotes, ol.notes { hyphens: manual; }
  td:not([align]), th:not([align]), h2, h3, h4, .footnotes li, .footnotes p, ol.notes li { text-align: left; }
  h1 { font-size: 20.74pt; font-weight: 400; line-height: 1.25; text-align: center; margin: 6mm 0 1.2em; }
  p.detail { text-align: center; font-size: 12pt; line-height: 1.2; margin: 0; }
  p.detail + p.detail { margin-top: 0.9em; }
  p.detail + :not(.detail) { margin-top: 2.6em; }
  /* The author and the date stand without their names; other details keep them. */
  .detail-author .detail-label, .detail-date .detail-label, .detail-authors .detail-label { display: none; }
  h2 { font-size: 17.28pt; font-weight: 700; line-height: 1.25; margin: 3.5ex 0 2.3ex; }
  h3 { font-size: 14.4pt; font-weight: 700; line-height: 1.2; margin: 3.25ex 0 1.5ex; }
  h4 { font-size: 12pt; font-weight: 700; margin: 3.25ex 0 1.5ex; }
  h2.abstract-head, h3.abstract-head { font-size: 10pt; text-align: center; margin: 0 0 0.6em; }
  .abstract { font-size: 10pt; line-height: 1.2; margin-left: 12mm; margin-right: 12mm; }
  p.abstract { text-indent: 1.5em; }
  .abstract-head + p.abstract { text-indent: 1.5em; }
  a { text-decoration: none; }
  ul, ol { margin: 0.5em 0; padding-left: 2.2em; }
  li { margin: 0.33em 0; }
  pre { font-size: 9pt; padding: 0.4em 0; margin: 0.8em 0; text-align: left; }
  pre.diagram.drawn svg { margin: 0 auto; }
  :not(pre) > code { background: none; padding: 0; font-size: 1em; }
  table { width: auto; margin: 1em auto; border-top: 0.08em solid #000; border-bottom: 0.08em solid #000; }
  th { font-weight: 400; border-bottom: 0.05em solid #000; padding: 0.35em 0.6em 0.25em; }
  td { padding: 0.12em 0.6em; }
  tbody tr:first-child td { padding-top: 0.3em; }
  tbody tr:last-child td { padding-bottom: 0.3em; }
  th:first-child, td:first-child { padding-left: 0; }
  th:last-child, td:last-child { padding-right: 0; }
  blockquote { margin: 0.8em 1.5em; }
  p.figure-caption { text-align: center; font-size: 11pt; margin-bottom: 1em; }
  p.figure-caption > em:first-child { font-weight: 400; }
  .footnotes h2 { font-size: 17.28pt; }
  ol.notes, .footnotes { font-size: 10pt; }
  .page-foot { font-size: 11pt; }
`,
  },
];

/** How each style draws a diagram (diagrams/vector.ts): its lines, boxes
 *  and bars in the style's own colours, and its words in the style's font.
 *  The look-alikes copy what their program's own drawing tool makes: Word's
 *  shapes (filled with the theme's first accent, white words), a Google
 *  drawing's (pale blue with a black outline), and a TikZ picture's (thin
 *  black lines, nothing filled; bars in pgfplots' first colour). */
export const DIAGRAM_THEMES: Record<PresetId, DiagramTheme> = {
  simplesaurus: { ink: "#55606d", line: 1, radius: 3, fill: "#eef3f9", boxInk: "#1f2328", frame: "none", text: "#1f2328", bar: "#0b5cad" },
  school: { ink: "#000", line: 1, radius: 0, fill: "none", boxInk: "#000", frame: "none", text: "#000", bar: "#595959" },
  report: { ink: "#0d2c54", line: 1.1, radius: 0, fill: "#e6edf7", boxInk: "#0d2c54", frame: "none", text: "#1b2430", bar: "#2a6ac1" },
  book: { ink: "#222", line: 0.8, radius: 0, fill: "none", boxInk: "#111", frame: "none", text: "#111", bar: "#555" },
  compact: { ink: "#4c5560", line: 1, radius: 2, fill: "#f0f3f7", boxInk: "#16191d", frame: "none", text: "#16191d", bar: "#0b5cad" },
  word: { ink: "#0b3f58", line: 1.2, radius: 0, fill: "#156082", boxInk: "#fff", frame: "none", text: "#000", bar: "#156082" },
  docs: { ink: "#000", line: 1, radius: 0, fill: "#cfe2f3", boxInk: "#000", frame: "none", text: "#000", bar: "#4285f4" },
  latex: { ink: "#000", line: 0.6, radius: 0, fill: "none", boxInk: "#000", frame: "none", text: "#000", bar: "#b3b3ff" },
};

/** Maths on the page: displayed maths too wide for the text scrolls on a
 *  web page and is never split across pages. */
const MATHS_CSS = `
  .math-display { overflow-x: auto; overflow-y: hidden; break-inside: avoid; }
`;

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

export interface PrintOptions {
  title: string;
  preset: PresetId;
  /** Lay out pages (PDF); null: a web page (HTML). */
  paper: PaperSpec | null;
  /** In-text citations are author-date (the reference list is alphabetical). */
  authorDate: boolean;
  /** The preview: pages on a grey desk. */
  preview?: boolean;
  /** Maths drawn (KaTeX, loaded by the caller for a document with maths),
   *  and KaTeX's styles with their fonts. Without it, maths shows as its
   *  TeX. */
  maths?: PrintMaths | null;
  /** Font, size, line spacing and margins asked for, over the style's. */
  text?: TextSettings;
  /** `@font-face` rules for the fonts the page carries (export-fonts.ts:
   *  those `fontsWanted` names), loaded by the caller. Without them the
   *  page uses what the reader's computer has. */
  fonts?: string;
}

/** The fonts a page in this style and text carries with it: those its font
 *  list names, and the code font when it has code or a drawing. */
export function fontsWanted(md: string, preset: PresetId, text?: TextSettings): ExportFamily[] {
  const stack = fontById(text?.font)?.stack ?? presetText(preset).stack;
  const mono = familiesIn(presetText(preset).mono)[0] ?? EXPORT_MONO;
  return [...familiesIn(stack), ...(/`/.test(md) || /^(?: {4}|\t)/m.test(md) ? [mono] : [])];
}

export interface PrintMaths {
  /** TeX as HTML, or null when it can't be drawn. */
  render(tex: string, display: boolean): string | null;
  css: string;
}


/** A style's own text: its font list, size in points, line height (CSS)
 *  and margins (mm), as its CSS sets them. */
export function presetText(id: PresetId): { stack: string; mono: string; size: number; leading: number; margins: number[]; word: FontId } {
  const p = PRESETS.find((x) => x.id === id) ?? PRESETS[0];
  const root = /:root \{([^}]*)\}/.exec(p.css)?.[1] ?? "";
  const get = (name: string) => new RegExp(`--${name}:\\s*([^;]+);`).exec(root)?.[1]?.trim() ?? "";
  return { stack: get("font"), mono: get("mono") || MONO, size: parseFloat(get("size")) || 11, leading: parseFloat(get("leading")) || 1.5, margins: p.margins, word: p.word };
}

/** CSS that sets the text asked for over the style's: the font, the body
 *  size (headings scaled with it, so they stay larger than the text, and
 *  the style's lead paragraphs and quotes at the text's size), and the line
 *  height. */
function textCss(preset: Preset, t: TextSettings): string {
  const font = fontById(t.font);
  const vars = [font ? `--font: ${font.stack};` : "", t.size ? `--size: ${t.size}pt;` : "", t.spacing ? `--leading: ${cssLeading(t.spacing)};` : ""].join(" ").trim();
  let css = vars ? `\n  :root { ${vars} }\n` : "";
  if (t.size) {
    const ratio = t.size / presetText(preset.id).size;
    const scaled = (pt: string) => `${+(parseFloat(pt) * ratio).toFixed(2)}pt`;
    for (const [, h, pt] of preset.css.matchAll(/^\s*(h[1-4]) \{ font-size: ([\d.]+)pt/gm)) css += `  ${h} { font-size: ${scaled(pt)}; }\n`;
    // Tables and references set in points.
    for (const [, name, pt] of preset.css.matchAll(/--((?:table|ref)-size):\s*([\d.]+)pt/g)) css += `  :root { --${name}: ${scaled(pt)}; }\n`;
    css += `  h2 + p, blockquote { font-size: 1em; }\n`;
  }
  return css;
}

/** Each heading named as GitHub names it (headings.ts), so a reference to
 *  a section and the contents list's links have somewhere to land. */
export function withHeadingIds(html: string): string {
  const found = [...html.matchAll(/<h([1-6])>([\s\S]*?)<\/h\1>/g)];
  const text = (inner: string) => inner.replace(/<[^>]+>/g, "").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").trim();
  const names = slugs(found.map((m) => text(m[2])));
  let i = 0;
  return html.replace(/<h([1-6])>([\s\S]*?)<\/h\1>/g, (_all, level: string, inner: string) => {
    const name = names[i++];
    return name ? `<h${level} id="${name.replace(/"/g, "")}">${inner}</h${level}>` : `<h${level}>${inner}</h${level}>`;
  });
}

/** Author-date styles: the footnote number after an in-text citation goes,
 *  and the citation itself, "(Smith, 2024)", links to its entry instead. Of
 *  "Smith (2024)" it is the year in brackets; a citation with no brackets
 *  (MLA's "Smith") has no link, as nothing says where it starts. */
export function linkCitations(html: string, notes: ReadonlySet<string> = new Set()): string {
  let out = "";
  let at = 0;
  // The notes, numbered among themselves in the order they are referred to.
  const numbers = new Map<string, number>();
  for (const m of html.matchAll(/<sup><a href="(#user-content-fn-([^"]*))" id="(user-content-fnref-[^"]*)" data-footnote-ref="" aria-describedby="footnote-label">\d+<\/a><\/sup>/g)) {
    out += html.slice(at, m.index);
    at = m.index + m[0].length;
    // A note of the writer's keeps its number (isNote).
    const note = decodeURIComponent(m[2] ?? "");
    if (notes.has(note)) {
      if (!numbers.has(note)) numbers.set(note, numbers.size + 1);
      out += `<sup><a href="${m[1]}" id="${m[3]}" class="note-ref">${numbers.get(note)}</a></sup>`;
      continue;
    }
    const from = openingBracket(out);
    if (from < 0) continue;
    out = `${out.slice(0, from)}<a class="cite" href="${m[1]}" id="${m[3]}">${out.slice(from)}</a>`;
  }
  return notesApart(out + html.slice(at), numbers);
}

/** The notes taken out of the references and listed before them under
 *  Notes, in the order of their numbers. */
function notesApart(html: string, numbers: ReadonlyMap<string, number>): string {
  if (!numbers.size) return html;
  const items: string[] = [];
  let out = html;
  for (const [key] of numbers) {
    const id = `user-content-fn-${encodeURIComponent(key)}`;
    const from = out.indexOf(`<li id="${id}">`);
    const to = from < 0 ? -1 : out.indexOf("</li>", from);
    if (to < 0) continue;
    items.push(out.slice(from, to + 5));
    out = out.slice(0, from) + out.slice(to + 5).replace(/^\n/, "");
  }
  if (!items.length) return html;
  const list = `<h2 id="notes-label" class="notes-head">Notes</h2>\n<ol class="notes">\n${items.join("\n")}\n</ol>\n`;
  // References with nothing left in them go.
  const refs = /<section data-footnotes=""[^>]*>\s*<h2[^>]*>[^<]*<\/h2>\s*<ol>\s*<\/ol>\s*<\/section>/.exec(out);
  if (refs) return out.slice(0, refs.index) + list + out.slice(refs.index + refs[0].length);
  const at = out.indexOf('<section data-footnotes=""');
  return at < 0 ? out + list : out.slice(0, at) + list + out.slice(at);
}

/** Where the bracket that closes at the end of `html` opens, or -1: none
 *  closes there, or there is a tag inside it. */
function openingBracket(html: string): number {
  if (!html.endsWith(")")) return -1;
  let depth = 0;
  for (let i = html.length - 1; i >= 0 && !/[<>]/.test(html.charAt(i)); i--) {
    if (html[i] === ")") depth++;
    else if (html[i] === "(" && --depth === 0) return i;
  }
  return -1;
}

/** Markdown to the document: references and figure captions marked up for
 *  the style, then either a web page or a document that lays out its pages. */
export function buildDocument(md: string, o: PrintOptions): string {
  const preset = PRESETS.find((p) => p.id === o.preset) ?? PRESETS[0];
  if (!preset) throw new Error("No export styles");
  // Front matter (Properties) has no place on the page.
  let body = polish(sanitize(micromark(withoutFrontMatter(md), { allowDangerousHtml: true, extensions: [gfm(), mathSyntax()], htmlExtensions: [gfmHtml(), mathHtml(o.maths ? (tex, display) => o.maths!.render(tex, display) : null)] })), DIAGRAM_THEMES[preset.id], preset.opening === "book")
    .replace(/<p>(?:&nbsp;|\u00a0)<\/p>/g, '<div class="page-break"></div>')
    // A figure's caption: the paragraph that starts "*Figure N.*".
    .replace(/<p(?: class="([^"]*)")?><em>(Figure \d+\.)<\/em>/g, (_m, cls: string | undefined, label: string) => `<p class="${cls ? `${cls} ` : ""}figure-caption"><em>${label}</em>`)
    // A table's, over it.
    .replace(/<p><em>(Table \d+\.)<\/em>/g, '<p class="figure-caption table-caption"><em>$1</em>')
    .replace(/<section data-footnotes="" class="footnotes"><h2 id="footnote-label" class="sr-only">Footnotes<\/h2>/, `<section data-footnotes="" class="footnotes ${o.authorDate ? "author-date" : "numbered"}"><h2 id="footnote-label">References</h2>`);
  body = withHeadingIds(body);
  if (o.authorDate) body = linkCitations(body, noteKeys(md));
  const date = new Date().toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });
  const paged = !!o.paper;
  const margins = o.text?.margin ? [o.text.margin, o.text.margin, o.text.margin, o.text.margin] : preset.margins;
  const css = BASE + "\n  p.table-caption { margin-top: 1em; margin-bottom: 0.3em; }\n" + preset.css + (o.text ? textCss(preset, o.text) : "") + (paged ? pageCss(margins, o.paper!, !!o.preview) : webCss(preset));
  const cfg = paged
    ? JSON.stringify({
        title: o.title,
        date,
        mm: 96 / 25.4,
        paper: o.paper,
        margins,
        opening: preset.opening,
        head: preset.head ?? "",
        foot: preset.foot ?? "",
        versoHead: preset.versoHead ?? "",
        rectoHead: preset.rectoHead ?? "",
        plainFirst: !!preset.plainFirst,
        chapters: !!preset.chapters,
        authorDate: o.authorDate,
      })
    : "";
  const n = nonce();
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="script-src 'nonce-${n}'; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(o.title)}</title>
<style>${o.fonts ? o.fonts + "\n" : ""}${css}${o.maths ? MATHS_CSS + o.maths.css : ""}</style>
</head>
<body>
<main class="doc" id="pl-src">
${body}
</main>
${paged ? `<script type="application/json" id="pl-cfg">${cfg.replace(/</g, "\\u003c")}</script>\n<script nonce="${n}">${PAGINATE}\n${LINKS}</script>` : `<script nonce="${n}">${SORT_REFERENCES}${WEB_OPENING}${WEB_FIT}</script>`}
${paged && o.preview ? `<script nonce="${n}" id="pl-preview">${PREVIEW}</script>\n` : ""}</body>
</html>
`;
}

/** Documents may hold raw HTML (from anyone, if shared). The exported page
 *  runs its own layout script, and its preview runs inside the app, so
 *  nothing executable from the document is kept: no scripts, frames,
 *  objects or forms, no event-handler attributes, no javascript: links.
 *  The HTML is parsed as a browser parses it (as `clean` in
 *  attachments-panel.ts does), so the checks see what a browser would run. */
export function sanitize(html: string): string {
  const t = document.createElement("template");
  t.innerHTML = html;
  // Gone with what's in them.
  t.content.querySelectorAll("script, style, iframe, object, embed, template, noscript, frame, frameset, applet, set, animate").forEach((n) => n.remove());
  // A task list's box: drawn as a character (the control itself goes below).
  t.content.querySelectorAll('li input[type="checkbox"]').forEach((box) => {
    const done = box.hasAttribute("checked");
    const drawn = document.createElement("span");
    drawn.className = done ? "task-box done" : "task-box";
    // Named for a screen reader. (No hidden text inside it: a printed
    // page showed it as a dot in the box.)
    drawn.setAttribute("role", "img");
    drawn.setAttribute("aria-label", done ? "Done" : "Not done");
    // (Its item has no bullet: the box stands where the bullet would.)
    box.closest("li")?.classList.add("task-list-item");
    box.replaceWith(drawn);
  });
  // Gone, keeping what's in them.
  t.content.querySelectorAll("link, meta, base, form, input, button, textarea, select").forEach((n) => n.replaceWith(...n.childNodes));
  t.content.querySelectorAll("*").forEach((n) => {
    for (const a of [...n.attributes]) {
      const name = a.name.toLowerCase();
      if (name.startsWith("on") || name === "formaction" || name === "srcdoc") n.removeAttribute(a.name);
      else if (ADDRESSES.has(name) && !safeAddress(a.value)) n.removeAttribute(a.name);
    }
  });
  return t.innerHTML;
}

/** The words a section that sums the document up is headed with. */
const ABSTRACT = /^(abstract|summary|executive summary)$/i;

/** The title block, marked so a style can lay it out: the title
 *  (`h1.doc-title`); the lines of details under it, each a paragraph that
 *  starts with its name in bold and a colon ("**Author:** Ada Lovelace",
 *  "**Date:** 17 November 2026": `p.detail.detail-author`, its name in
 *  `.detail-label`); and, when the first section after them is headed
 *  Abstract or Summary, that heading (`.abstract-head`) and its text
 *  (`.abstract`). Nothing is written in the Markdown for it: these are the
 *  lines a document already opens with. */
function titleBlock(root: DocumentFragment): void {
  const h1 = root.firstElementChild;
  if (h1?.tagName !== "H1") return;
  h1.classList.add("doc-title");
  let el = h1.nextElementSibling;
  for (; el?.tagName === "P"; el = el.nextElementSibling) {
    // Details written on lines one after another are one paragraph in
    // Markdown: each line that starts with a name is given its own.
    for (const strong of [...el.querySelectorAll(":scope > strong")].slice(1)) {
      const before = strong.previousSibling;
      if (!(before instanceof Text) || !before.data.endsWith("\n") || !/^\p{L}[\p{L} ]{0,24}:$/u.test(strong.textContent ?? "")) continue;
      before.data = before.data.trimEnd();
      // (Each later name is still in this line: it is moved out in its turn.)
      const line = document.createElement("p");
      const from: Element = strong.parentElement ?? el;
      while (strong.nextSibling) line.append(strong.nextSibling);
      line.prepend(strong);
      from.after(line);
    }
    const label = el.firstChild;
    const name = label instanceof Element && label.tagName === "STRONG" ? /^(\p{L}[\p{L} ]{0,24}):$/u.exec(label.textContent ?? "")?.[1] : undefined;
    if (!(label instanceof Element) || !name) break;
    el.classList.add("detail", `detail-${name.trim().toLowerCase().replace(/\s+/g, "-")}`);
    label.classList.add("detail-label");
  }
  if (!el || !/^H[23]$/.test(el.tagName) || !ABSTRACT.test((el.textContent ?? "").trim())) return;
  el.classList.add("abstract-head");
  for (let part = el.nextElementSibling; part && !/^H[1-6]$/.test(part.tagName); part = part.nextElementSibling) part.classList.add("abstract");
}

/** What Markdown's HTML doesn't say, for a page that reads well: a drawing
 *  in box characters is marked as one (its lines are set to join, and it is
 *  scaled whole, never wrapped); `==text==` is a highlight, as Obsidian
 *  shows it; and Obsidian's `%%comments%%`, which are the writer's own, are
 *  left out. Text in code is never touched. */
export function polish(html: string, drawn?: DiagramTheme, dropCaps = false): string {
  const t = document.createElement("template");
  t.innerHTML = html;
  for (const pre of t.content.querySelectorAll("pre")) {
    // Drawn by hand: its ink, in the colours for a light page.
    if (pre.querySelector("code.language-drawing")) {
      pre.classList.add("diagram", "drawn", "ink");
      pre.innerHTML = inkSvg(splitBlock(pre.textContent ?? "").source);
      continue;
    }
    if (!DIAGRAM.test(pre.textContent ?? "")) continue;
    pre.classList.add("diagram");
    // For a style, the drawing is redrawn as shapes in the style's look.
    if (drawn) {
      pre.classList.add("drawn");
      pre.innerHTML = drawingSvg(pre.textContent ?? "", drawn);
    }
  }
  titleBlock(t.content);
  // A paragraph that opens a section but isn't the start of prose: it
  // starts with code or a number, is a label ("Goals:"), or is too short
  // to hold a dropped letter. (For a style that drops the first letter.)
  for (const p of dropCaps ? t.content.querySelectorAll("h2 + p, p:first-child") : []) {
    const text = p.textContent ?? "";
    const first = p.firstChild;
    if (!(first instanceof Text) || !/^["'“‘(]?\p{Lu}/u.test(text) || text.length < 140 || /:\s*$/.test(text)) p.classList.add("no-drop");
  }
  // A picture with words beside it is part of its line, not a figure.
  for (const img of t.content.querySelectorAll("p > img, li > img, td > img, th > img, a > img")) {
    const line = img.closest("p, li, td, th");
    if (line && (line.textContent ?? "").trim()) img.classList.add("inline");
  }
  // An Obsidian callout: a quote whose first line is "[!type] Title".
  for (const quote of [...t.content.querySelectorAll("blockquote")]) {
    const first = quote.firstElementChild;
    const text = first?.tagName === "P" ? first.firstChild : null;
    const m = text?.nodeType === 3 ? /^\[!([A-Za-z]+)\][+-]?[ \t]*([^\n]*)\n?/.exec((text as Text).data) : null;
    if (!m || !first) continue;
    const kind = m[1].toLowerCase();
    (text as Text).data = (text as Text).data.slice(m[0].length);
    const box = document.createElement("div");
    box.className = `callout callout-${kind}`;
    const title = document.createElement("p");
    title.className = "callout-title";
    title.textContent = m[2].trim() || kind[0].toUpperCase() + kind.slice(1);
    box.append(title, ...quote.childNodes);
    if (!(first.textContent ?? "").trim() && !first.children.length) first.remove();
    quote.replaceWith(box);
  }
  const walk = document.createTreeWalker(t.content, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) if (!(n.parentElement?.closest("pre, code, .katex, [role=math], math, script, style"))) texts.push(n as Text);
  for (const text of texts) {
    const value = text.data;
    if (!value.includes("==") && !value.includes("%%")) continue;
    const without = value.replace(/%%[^%]*?%%/g, "");
    const parts = without.split(/==(?=\S)([^=\n]*?\S)==/);
    if (parts.length === 1 && without === value) continue;
    const out: Node[] = [];
    parts.forEach((part, i) => {
      if (!part) return;
      if (i % 2) {
        const mark = document.createElement("mark");
        mark.textContent = part;
        out.push(mark);
      } else out.push(document.createTextNode(part));
    });
    text.replaceWith(...out);
  }
  // A paragraph that was only a comment.
  // (Not one holding a no-break space: that is a page break.)
  for (const p of t.content.querySelectorAll("p")) if (/^[ \t\n]*$/.test(p.textContent ?? "") && !p.children.length) p.remove();
  return t.innerHTML;
}

/** Box-drawing characters: a block of code that has them is a drawing. */
const DIAGRAM = /[┌┐└┘│─╭╮╰╯├┤┬┴┼█▓▒░]/;

const ADDRESSES = new Set(["href", "src", "xlink:href", "action", "poster", "background", "cite", "data"]);

/** An address a document may link or load: one on this page or beside the
 *  file, or a web, mail or telephone address, or an image written into it.
 *  Browsers ignore spaces and control characters inside a scheme. */
function safeAddress(value: string): boolean {
  const v = value.replace(/[\u0000-\u0020]/g, "").toLowerCase();
  const scheme = /^([a-z][a-z0-9+.-]*):/.exec(v)?.[1];
  if (!scheme) return true;
  return scheme === "http" || scheme === "https" || scheme === "mailto" || scheme === "tel" || v.startsWith("data:image/");
}

/** A different number each time: the page's policy runs only the scripts
 *  that carry it, so nothing from the document can run even if it got past
 *  `sanitize`. */
function nonce(): string {
  const b = new Uint8Array(16);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b));
}

/** The PDF preview in Export runs in a frame that can't reach the window
 *  and the window can't reach into: once laid out, the page scales its
 *  sheet down to fit the frame (only the preview; printing is 1:1), and it
 *  prints itself when the window sends "print". After PAGINATE, so its
 *  load listener runs once the pages exist (or when they do: "pl-paged"). */
const PREVIEW = String.raw`
(() => {
  const fit = () => {
    const root = document.documentElement;
    root.style.zoom = "1";
    const sheet = (document.querySelector(".page")?.offsetWidth ?? document.body.offsetWidth) + 32;
    root.style.zoom = String(Math.min(1, window.innerWidth / sheet));
  };
  window.addEventListener("load", fit);
  // (Pages laid out once maths' fonts came in.)
  window.addEventListener("pl-paged", fit);
  window.addEventListener("message", (e) => {
    if (e.source !== parent || e.data !== "print") return;
    window.focus();
    window.print();
  });
})();
`;

/** Wide blocks made to fit the text's width (`root`: where to look).
 *  - A drawing is scaled down whole: its lines must not break.
 *  - Code shrinks a little (a listing set small because of one long line
 *    can't be read), then its long lines wrap.
 *  - A table shrinks its type, down to about three quarters; if it is
 *    still too wide its cells may break words ("tight").
 *  Used by the web page (again when the window is resized) and by the
 *  paged document (once, at the column's width). */
const FIT = String.raw`
const plFit = (root) => {
  for (const pre of root.querySelectorAll("pre")) {
    pre.style.fontSize = pre.style.whiteSpace = pre.style.overflowWrap = "";
    const cs = getComputedStyle(pre);
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    const base = parseFloat(cs.fontSize);
    const diagram = pre.classList.contains("diagram");
    const floor = base * (diagram ? 0.3 : 0.85);
    let size = base;
    for (let i = 0; i < 6 && pre.scrollWidth > pre.clientWidth + 1 && size > floor; i++) {
      size = Math.max(floor, size * ((pre.clientWidth - pad) / (pre.scrollWidth - pad)) * 0.99);
      pre.style.fontSize = size + "px";
    }
    if (pre.scrollWidth > pre.clientWidth + 1 && !diagram) {
      pre.style.whiteSpace = "pre-wrap";
      pre.style.overflowWrap = "anywhere";
    }
  }
  for (const table of root.querySelectorAll("table")) {
    table.style.fontSize = "";
    table.classList.remove("tight");
    const box = getComputedStyle(table.parentElement);
    const room = table.parentElement.clientWidth - parseFloat(box.paddingLeft) - parseFloat(box.paddingRight);
    const base = parseFloat(getComputedStyle(table).fontSize);
    const floor = base * 0.75;
    let size = base;
    for (let i = 0; i < 6 && table.offsetWidth > room + 1 && size > floor; i++) {
      size = Math.max(floor, size * (room / table.offsetWidth) * 0.99);
      table.style.fontSize = size + "px";
    }
    for (const cell of table.querySelectorAll("th, td")) cell.style.width = "";
    table.style.tableLayout = "";
    // (Or it fits only because one unbreakable string was given nearly
    // all the width, and the other columns a word each.)
    const unbreakable = [...table.querySelectorAll("th, td")].some((cell) => /\S{31,}/.test(cell.textContent ?? ""));
    if (table.offsetWidth > room + 1 || unbreakable) {
      // Still too wide: something in it can't be broken between words (a
      // long address, a string with no spaces). Its cells may break
      // anywhere, and its columns are set by what they hold, within
      // limits, so that one such cell doesn't take the whole width and
      // leave the others a word wide.
      table.classList.add("tight");
      const rows = [...table.rows];
      const columns = Math.max(...rows.map((r) => r.cells.length), 1);
      const need = Array.from({ length: columns }, (_, c) => Math.min(30, Math.max(6, ...rows.map((r) => (r.cells[c]?.textContent ?? "").trim().length))));
      const total = need.reduce((a, b) => a + b, 0);
      table.style.tableLayout = "fixed";
      [...(rows[0]?.cells ?? [])].forEach((cell, c) => (cell.style.width = (need[c] / total) * 100 + "%"));
    }
  }
};`;

/** A web page's wide blocks fit the text's width, as on a PDF's pages
 *  (FIT). Again when the window is resized. */
const WEB_FIT = String.raw`
(() => {
  ${FIT}
  const fit = () => plFit(document);
  fit();
  let timer = 0;
  window.addEventListener("resize", () => { clearTimeout(timer); timer = setTimeout(fit, 100); });
})();`;

/** A web page's opening: the title and the short lines under it (date,
 *  status, author), gathered as the PDF's opening page gathers them. */
const WEB_OPENING = String.raw`
(() => {
  const doc = document.getElementById("pl-src");
  const h1 = doc && doc.firstElementChild;
  if (!h1 || h1.tagName !== "H1") return;
  const head = document.createElement("header");
  head.className = "web-opening";
  h1.before(head);
  head.append(h1);
  // (Every line of details, and otherwise the short lines: a subtitle.)
  const opens = (p) => p && p.tagName === "P" && (p.classList.contains("detail") ? head.children.length < 12 : p.textContent.length < 320 && head.children.length < 4);
  while (opens(head.nextElementSibling)) head.append(head.nextElementSibling);
})();`;

/** The web page (HTML export): the preset's opening, made for a screen
 *  rather than a sheet of paper. */
function webCss(p: Preset): string {
  const common = `
  .web-opening { margin: 0 0 2.4em; }
  .web-opening h1 { margin: 0 0 0.4em; }
  .web-opening p { text-indent: 0; margin: 0.2em 0; color: var(--muted); }
`;
  if (p.opening === "book")
    return common + `
  .web-opening { text-align: center; padding: 2.4em 0 1em; }
  .web-opening p { font-style: italic; text-align: center; }
  /* On a screen a chapter is set off by space, not a new page. */
  h2 { padding-top: 0; margin-top: 3.6em; }
`;
  if (p.opening === "cover")
    return common + `
  .web-opening h1 { margin: -56px -28px 0; padding: 88px 40px 28px; background: linear-gradient(160deg, var(--accent) 0%, #163f75 58%, var(--accent-2) 100%); color: #fff; font-size: 30pt; line-height: 1.08; letter-spacing: -0.015em; border-radius: 0 0 12px 12px; }
  .web-opening p:first-of-type { padding-top: 1.4em; }
  .web-opening p:first-of-type::before { content: ""; display: block; width: 56px; height: 3px; background: var(--accent-2); margin-bottom: 1em; }
  .web-opening p strong { color: var(--text); }
  @media (max-width: 600px) { .web-opening h1 { padding: 56px 24px 20px; font-size: 24pt; } }
`;
  return common;
}

function pageCss(margins: number[], paper: PaperSpec, preview: boolean): string {
  return `
  @page { size: ${paper.width}mm ${paper.height}mm; margin: 0; }
  /* A picture is never taller than the page has room for, with its caption
     (it ran off the foot of the page, and the caption with it). */
  :root { --max-figure: ${Math.round((paper.height - margins[0] - margins[1]) * 0.86)}mm; }
  html, body { margin: 0; padding: 0; }
  .doc { max-width: none; margin: 0; padding: 0; }
  #pl-src { position: absolute; left: -10000px; top: 0; width: ${paper.width - margins[2] - margins[3]}mm; }
  .page { position: relative; width: ${paper.width}mm; height: ${paper.height}mm; overflow: hidden; background: #fff; break-after: page; page-break-after: always; }
  .page:last-of-type { break-after: auto; page-break-after: auto; }
  /* Printed: a page a hair shorter than the paper, so rounding never spills
     a sliver onto a blank sheet; the text's off-screen copy isn't printed. */
  @media print {
    .page { height: calc(${paper.height}mm - 0.5mm); }
    #pl-src { display: none; }
  }
  .page-body { position: absolute; overflow: hidden; }
  .page-head, .page-foot { position: absolute; display: flex; gap: 6mm; line-height: 1.2; white-space: nowrap; }
  .page-head > span, .page-foot > span { flex: 1 1 0; min-width: 0; overflow: hidden; text-overflow: ellipsis; }
  .page-head > span:empty, .page-foot > span:empty { flex: 0 0 0; }
  .page-head > :nth-child(3), .page-foot > :nth-child(3) { text-align: right; }
  .page-head > :nth-child(2), .page-foot > :nth-child(2) { text-align: center; }
  /* A figure with its caption: placed as one. */
  .figure { break-inside: avoid; margin: 0 0 var(--para-gap); }
  ${preview ? `@media screen { html { background: #e8eaed; } .page { margin: 16px auto; box-shadow: 0 1px 4px rgba(0,0,0,.18); } }` : ""}
`;
}

/** Where each link is on the laid-out pages, as JSON. WebKitGTK prints links
 *  as plain text, so the app asks for this before it prints and writes the
 *  links into the PDF (src-tauri/src/pdf_links.rs, which has the same shape).
 *  Places are fractions of the page from its top left; a link over several
 *  lines has an area for each. */
const LINKS = String.raw`function plLinks() {
  const pages = [...document.querySelectorAll(".page")];
  const out = [];
  pages.forEach((page, n) => {
    const box = page.getBoundingClientRect();
    for (const a of page.querySelectorAll("a[href]")) {
      const link = {};
      const href = a.getAttribute("href");
      if (href.startsWith("#")) {
        let id = href.slice(1);
        try { id = decodeURIComponent(id); } catch { /* as written */ }
        const target = document.getElementById(id) || document.getElementById(href.slice(1));
        const on = target && target.closest(".page");
        if (!on) continue;
        const top = on.getBoundingClientRect();
        link.to = { page: pages.indexOf(on), y: (target.getBoundingClientRect().top - top.top) / top.height };
      } else if (/^(https?|mailto|tel):/i.test(a.href)) link.url = a.href;
      else continue; // beside the document: nowhere from a PDF
      const range = document.createRange();
      range.selectNodeContents(a);
      const lines = [];
      for (const r of range.getClientRects()) {
        if (!r.width || !r.height) continue;
        const last = lines[lines.length - 1];
        const middle = (r.top + r.bottom) / 2;
        if (last && ((middle > last.top && middle < last.bottom) || (r.top <= last.top && r.bottom >= last.bottom))) {
          last.left = Math.min(last.left, r.left);
          last.right = Math.max(last.right, r.right);
          last.top = Math.min(last.top, r.top);
          last.bottom = Math.max(last.bottom, r.bottom);
        } else lines.push({ left: r.left, right: r.right, top: r.top, bottom: r.bottom });
      }
      for (const l of lines) out.push({ page: n, x: (l.left - box.left) / box.width, y: (l.top - box.top) / box.height, w: (l.right - l.left) / box.width, h: (l.bottom - l.top) / box.height, ...link });
    }
  });
  return JSON.stringify(out);
}`;

/** For the web page: references in author-date styles in alphabetical order. */
const SORT_REFERENCES = `(() => {
  const ol = document.querySelector(".footnotes.author-date ol");
  if (ol) [...ol.children].sort((a, b) => a.textContent.trim().localeCompare(b.textContent.trim())).forEach((li) => ol.append(li));
})();`;

/** Runs in the exported document: lays the content out on pages. */
const PAGINATE = String.raw`function plLayout() {
  const cfg = JSON.parse(document.getElementById("pl-cfg").textContent);
  const src = document.getElementById("pl-src");
  const mm = cfg.mm;
  const W = cfg.paper.width, H = cfg.paper.height;
  const [mt, mb, mi, mo] = cfg.margins;
  ${SORT_REFERENCES}

  // Wide drawings, code and tables fit the text column (FIT). (The source
  // is laid out at the column's width, the same on every page.)
  ${FIT}
  plFit(src);

  // A figure (an image or a diagram) and its caption are one block.
  for (const cap of [...src.querySelectorAll(":scope > p.figure-caption")]) {
    const pic = cap.previousElementSibling;
    if (!pic || !isPicture(pic)) continue;
    const fig = document.createElement("div");
    fig.className = "figure";
    pic.before(fig);
    fig.append(pic, cap);
  }
  const blocks = [...src.children];

  const pages = [];
  let body = null, section = "";
  // One pass, each value given by a function: a title or heading is put in
  // as it is. (A string given to replace() has patterns of its own: "$&"
  // and "$'" in a heading such as "Revenue (US$'000)" pasted in pieces of
  // the template; and a second replace() would fill a "{page}" that was
  // part of the title.)
  const fill = (tpl, n) => tpl.replace(/\{(title|section|date|page|pages)\}/g, (_, k) => ({ title: "<b>" + esc(cfg.title) + "</b>", section: esc(section), date: esc(cfg.date), page: '<span class="pn">' + n + "</span>", pages: '<span class="pt"></span>' })[k]);
  // A heading put into a head or foot before it is split into its columns at "|".
  const inCell = (s) => esc(s).replace(/\|/g, "&#124;").replace(/\{/g, "&#123;");
  function esc(s) { return String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]); }
  function newPage(kind) {
    const n = pages.length + 1;
    const right = n % 2 === 1;
    const left = cfg.paper.mirrored ? (right ? mi : mo) : mi;
    const rightM = cfg.paper.mirrored ? (right ? mo : mi) : mo;
    const page = document.createElement("section");
    page.className = "page" + (kind ? " " + kind : "");
    const b = document.createElement("div");
    b.className = "page-body" + (kind === "opening-page" ? " opening" : "");
    // A cover runs to the edges of the paper.
    b.style.cssText = kind === "opening-page" && cfg.opening === "cover" ? "inset:0" : "top:" + mt + "mm;bottom:" + mb + "mm;left:" + left + "mm;right:" + rightM + "mm";
    page.append(b);
    const sec = section;
    page._parts = { left, rightM, right, sec };
    document.body.append(page);
    pages.push(page);
    body = b;
    // Pictures that didn't fit on the last page open this one.
    if (kind !== "opening-page") {
      const w = waiting;
      waiting = [];
      for (const f of w) { body.append(f); if (over() && !fitDrawing(f) && body.children.length > 1) { f.remove(); waiting.push(f); } }
    }
    return b;
  }
  const over = () => body.scrollHeight > body.clientHeight + 1;
  // A drawing (diagrams/vector.ts) that is a little too tall for what is
  // left of the page is drawn smaller, so the page isn't left part empty
  // and the drawing sent on; and one taller than a whole page is fitted to
  // the page, where it was cut off at the foot. Not below SMALLEST of its
  // size beside other things: smaller than that it goes to the next page.
  const SMALLEST = 0.7;
  function fitDrawing(el) {
    const svg = el.matches("pre.drawn") ? el.firstElementChild : el.classList.contains("figure") ? el.querySelector(":scope > pre.drawn > svg") : null;
    const box = svg && svg.viewBox && svg.viewBox.baseVal;
    if (!box || !box.height) return false;
    const pre = svg.parentElement;
    const tall = pre.clientHeight;
    const want = tall - (body.scrollHeight - body.clientHeight) - 2;
    const alone = body.children.length === 1;
    if (want < 40 || (!alone && want < tall * SMALLEST)) return false;
    svg.style.height = want + "px";
    svg.style.width = (want * box.width) / box.height + "px";
    if (!over()) return true;
    svg.style.height = svg.style.width = "";
    return false;
  }
  const isHeading = (el) => /^H[1-6]$/.test(el.tagName);
  // A short paragraph that ends in a colon introduces what comes next (a
  // drawing, code, a table), and stays with it as a heading does.
  const introduces = (el) => el.tagName === "P" && /:\s*$/.test(el.textContent) && el.textContent.length < 400;
  // So does a short paragraph alone under its heading: with the picture
  // gone to the next page the two would be all there is of the section.
  const opens = (el) => el.tagName === "P" && el.textContent.length < 320 && !!el.previousElementSibling && isHeading(el.previousElementSibling);
  const leadsIn = (el) => isHeading(el) || introduces(el) || opens(el);
  // Pictures float: one that doesn't fit waits for the top of the next page
  // while the text after it fills this one, as in typeset documents.
  function isPicture(el) {
    return (el.tagName === "P" && el.children.length === 1 && el.firstElementChild.tagName === "IMG" && !el.textContent.trim()) || (el.tagName === "PRE" && (el.classList.contains("diagram") || /[┌┐└┘│─]/.test(el.textContent)));
  }
  const floats = (el) => el.classList.contains("figure") || isPicture(el);
  let waiting = [];
  const isCaption = (el) => el.matches("p.figure-caption");

  // The opening: a cover or title page holds the title and the short lines
  // under it (date, scope, author); the text then starts on the next page.
  let queue = blocks.slice();
  if (cfg.opening !== "inline" && queue[0] && queue[0].tagName === "H1") {
    newPage("opening-page");
    body.append(queue.shift());
    // A book's title page takes a subtitle and an author, not the first lines of the story.
    const short = cfg.opening === "book" ? 160 : 320;
    // (Every line of details, and otherwise the short lines: a subtitle.)
    while (queue[0] && queue[0].tagName === "P" && (queue[0].classList.contains("detail") ? body.children.length < 12 : queue[0].textContent.length < short && body.children.length < (cfg.opening === "book" ? 3 : 4))) body.append(queue.shift());
    // A book: the title page's back is blank, so the text starts on a right-hand page.
    if (cfg.opening === "book" && cfg.paper.mirrored) newPage("blank-page");
    newPage();
  } else newPage();

  // Split a block so that its first part fits on this page: returns the rest
  // (or the block unchanged when nothing fits).
  // A list carries on over the page between its items; and where the item
  // that doesn't fit holds a list of its own, inside that list, however
  // deep. (A checklist is often one item with every step under it: moved
  // whole, it left the page before it empty and ran off the foot of its
  // own.) The first part goes into the host given; the rest is returned, or
  // the list itself, as it was, when not even its first item fits.
  function splitList(list, host) {
    const items = [...list.children];
    const head = list.cloneNode(false);
    host.append(head);
    let k = 0, carried = null;
    for (; k < items.length; k++) {
      const item = items[k];
      head.append(item);
      if (!over()) continue;
      item.remove();
      const inner = item.lastElementChild;
      if (inner && (inner.tagName === "UL" || inner.tagName === "OL")) {
        // The item's own line stays, with as much of its list as fits.
        const part = item.cloneNode(false);
        while (item.firstChild !== inner) part.append(item.firstChild);
        head.append(part);
        const rest = over() ? inner : splitList(inner, part);
        if (rest === inner) {
          while (part.lastChild) item.prepend(part.lastChild);
          part.remove();
        } else {
          // What is left of the item carries on without a second bullet.
          inner.remove();
          item.classList.add("continued");
          item.append(rest);
          carried = item;
        }
      }
      break;
    }
    if (k === 0 && !carried) { head.remove(); for (const i of items) list.append(i); return list; }
    const rest = list.cloneNode(false);
    if (list.tagName === "OL") rest.start = (list.start || 1) + k;
    for (const i of items.slice(k)) rest.append(i);
    return rest;
  }
  function split(el) {
    if (el.tagName === "TABLE") {
      const rows = [...el.tBodies[0]?.rows ?? []];
      if (rows.length < 2) return el;
      const head = el.cloneNode(false);
      if (el.tHead) head.append(el.tHead.cloneNode(true));
      const tb = document.createElement("tbody");
      head.append(tb);
      body.append(head);
      let k = 0;
      while (k < rows.length) { tb.append(rows[k]); if (over()) { rows[k].remove(); break; } k++; }
      // (Not one row alone at the foot of a page, nor at the top of the next.)
      if (k === rows.length - 1 && k > 2) { rows[k - 1].remove(); k--; }
      if (k < 2 && rows.length > 3) { head.remove(); for (const r of rows) el.tBodies[0].append(r); return el; }
      if (k === 0) { head.remove(); for (const r of rows) el.tBodies[0].append(r); return el; }
      const rest = el.cloneNode(false);
      if (el.tHead) rest.append(el.tHead.cloneNode(true));
      const rb = document.createElement("tbody");
      for (const r of rows.slice(k)) rb.append(r);
      rest.append(rb);
      return k === rows.length ? null : rest;
    }
    if (el.tagName === "UL" || el.tagName === "OL") return splitList(el, body);
    if (el.matches("section.footnotes")) {
      const ol = el.querySelector("ol");
      const items = ol ? [...ol.children] : [];
      if (items.length < 2) return el;
      const head = el.cloneNode(false);
      const h = el.querySelector(":scope > h2");
      if (h) head.append(h.cloneNode(true));
      const hol = ol.cloneNode(false);
      head.append(hol);
      body.append(head);
      let k = 0;
      while (k < items.length) { hol.append(items[k]); if (over()) { items[k].remove(); break; } k++; }
      if (k === 0) { head.remove(); for (const i of items) ol.append(i); return el; }
      const rest = el.cloneNode(false);
      rest.classList.add("continued");
      const rol = ol.cloneNode(false);
      rol.start = (ol.start || 1) + k;
      for (const i of items.slice(k)) rol.append(i);
      rest.append(rol);
      return rest;
    }
    if (el.tagName === "PRE") {
      const lines = el.textContent.replace(/\n$/, "").split("\n");
      if (lines.length < 4) return el;
      // A drawing that fits on a page of its own moves there whole, and so
      // does a short piece of code. A longer listing carries on over the
      // page: moved whole, it left most of a page blank before it.
      body.append(el);
      const tooTall = el.offsetHeight > body.clientHeight;
      el.remove();
      const whole = el.classList.contains("diagram") || lines.length < 12;
      if (!tooTall && body.children.length && whole) return el;
      const make = (ls) => { const p = el.cloneNode(false); const c = document.createElement("code"); c.textContent = ls.join("\n"); p.append(c); return p; };
      const head = make([]);
      body.append(head);
      let k = 0;
      while (k < lines.length) { head.firstChild.textContent = lines.slice(0, k + 1).join("\n"); if (over()) break; k++; }
      if (k < 3 || lines.length - k < 3) { head.remove(); return el; }
      head.firstChild.textContent = lines.slice(0, k).join("\n");
      return make(lines.slice(k));
    }
    if (el.tagName === "P" && !isCaption(el)) {
      // Between lines: the line that doesn't fit and everything after it.
      body.append(el);
      const box = body.getBoundingClientRect();
      const lines = lineTops(el);
      if (lines.length < 4) { el.remove(); return el; }
      let cut = -1;
      for (let i = 0; i < lines.length; i++) if (lines[i].bottom > box.bottom + 0.5) { cut = i; break; }
      if (cut < 2 || lines.length - cut < 2) { el.remove(); return el; }
      // Finding the text at a point only works for points in the window:
      // bring the line into view for the lookup, then put the scroll back.
      const before = window.scrollY;
      window.scrollTo(0, before + lines[cut].top - window.innerHeight / 2);
      const line = lineTops(el)[cut];
      const left = body.getBoundingClientRect().left;
      const r = line ? caretAt(left + 1, line.top + (line.bottom - line.top) / 2, el) : null;
      window.scrollTo(0, before);
      if (!r) { el.remove(); return el; }
      const tail = document.createRange();
      tail.setStart(r.startContainer, r.startOffset);
      tail.setEndAfter(el.lastChild);
      const rest = el.cloneNode(false);
      rest.classList.add("continued");
      rest.append(tail.extractContents());
      if (over()) { // safety: put it back
        el.append(...rest.childNodes);
        el.remove();
        return el;
      }
      return rest;
    }
    return el;
  }
  function lineTops(el) {
    const r = document.createRange();
    r.selectNodeContents(el);
    const tops = [];
    for (const q of r.getClientRects()) {
      const last = tops[tops.length - 1];
      if (!last || q.top >= last.bottom - 1) tops.push({ top: q.top, bottom: q.bottom });
      else last.bottom = Math.max(last.bottom, q.bottom);
    }
    return tops;
  }
  function caretAt(x, y, within) {
    let r = null;
    if (document.caretRangeFromPoint) r = document.caretRangeFromPoint(x, y);
    else if (document.caretPositionFromPoint) { const p = document.caretPositionFromPoint(x, y); if (p) { r = document.createRange(); r.setStart(p.offsetNode, p.offset); } }
    return r && within.contains(r.startContainer) ? r : null;
  }

  while (queue.length) {
    const el = queue.shift();
    if (el.classList.contains("page-break")) { if (body.children.length) newPage(); continue; }
    if (el.tagName === "H2") section = el.textContent.trim();
    // (The reference list is a section too, headed inside its own block.)
    if (el.matches("section.footnotes:not(.continued)")) section = el.querySelector(":scope > h2")?.textContent.trim() || section;
    // A chapter starts a new page (and its first page has no running head).
    if (cfg.chapters && el.tagName === "H2") {
      if (body.children.length) newPage();
      body.parentElement.classList.add("chapter-page");
      body.parentElement._parts.sec = section;
    }
    // A picture waiting for the next page doesn't wait past the start of
    // the next section: it would turn up under another heading, in the
    // middle of that section's text or table. The page ends here instead.
    while (waiting.length && (el.tagName === "H1" || el.tagName === "H2")) newPage();
    body.append(el);
    if (!over() || fitDrawing(el)) continue;
    el.remove();
    // (Not one straight under its heading: text would not follow it up
    // the page, and the heading would be left alone at the foot. Both go
    // to the next page, below.)
    if (floats(el) && body.children.length && !leadsIn(body.lastElementChild)) { waiting.push(el); continue; }
    const rest = split(el);
    if (rest !== el) { if (rest) queue.unshift(rest); newPage(); continue; }
    if (!body.children.length) { body.append(el); newPage(); continue; } // taller than a page and can't split
    // Nothing of it fits. What belongs with it goes to the next page too:
    // the picture a caption describes, and headings that introduce it.
    const carry = [];
    const take = () => { const last = body.lastElementChild; carry.unshift(last); last.remove(); };
    if (isCaption(el) && body.children.length > 1) take();
    if (body.children.length > 1 && (introduces(body.lastElementChild) || opens(body.lastElementChild))) take();
    while (body.children.length > 1 && isHeading(body.lastElementChild)) take();
    newPage();
    for (const c of carry) body.append(c);
    queue.unshift(el);
  }
  while (waiting.length) newPage();
  if (body && !body.children.length && pages.length > 1) { pages.pop().remove(); }

  // Running heads and feet.
  const total = pages.length;
  pages.forEach((page, i) => {
    const n = i + 1;
    const p = page._parts;
    const opening = page.classList.contains("opening-page");
    // A cover has no running heads; with plainFirst, neither has page one.
    if (opening && cfg.opening === "cover") return;
    if (!opening && i === 0 && cfg.plainFirst) return;
    // A book: nothing on the title page or its blank back; a chapter's first page has only its number.
    if (cfg.opening === "book" && (opening || page.classList.contains("blank-page"))) return;
    const head = cfg.versoHead && cfg.rectoHead ? (p.right ? cfg.rectoHead : cfg.versoHead) : cfg.head;
    const add = (tpl, cls, edge) => {
      if (!tpl) return;
      const d = document.createElement("div");
      d.className = cls;
      d.style.cssText = "left:" + p.left + "mm;right:" + p.rightM + "mm;" + edge;
      for (const part of tpl.split("|")) { const s = document.createElement("span"); s.innerHTML = fill(part, n); d.append(s); }
      d.querySelectorAll(".pt").forEach((e) => (e.textContent = total));
      page.append(d);
    };
    // The section a page continues, for running heads: its first heading, or the last one before it.
    // A book: the title where there's no chapter, and none on the first page of text.
    const firstText = cfg.opening === "book" && /opening-page|blank-page/.test(pages[i - 1]?.className ?? "");
    if (!page.classList.contains("chapter-page") && !firstText) add(head.replace("{section}", () => inCell(p.sec || (cfg.opening === "book" ? cfg.title : ""))), "page-head", "top:" + Math.max(7, mt * 0.42) + "mm");
    add(cfg.foot.replace("{section}", () => inCell(p.sec)), "page-foot", "bottom:" + Math.max(6, mb * 0.38) + "mm");
  });
  src.remove();
  document.documentElement.dataset.pages = String(total);
}
// The page is measured once its fonts are in: those it carries (text set in
// a stand-in font takes a different number of lines) and maths' (they load
// as it is first drawn).
window.addEventListener("load", () => {
  if (document.fonts && (document.fonts.size || document.querySelector("#pl-src .katex"))) document.fonts.ready.then(() => { plLayout(); window.dispatchEvent(new Event("pl-paged")); });
  else plLayout();
});`;
