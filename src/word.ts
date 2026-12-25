// Word export: clean Markdown (the same text the other exports start from,
// citations already written out in the chosen style) made into a .docx.
// Used by the Export window and by `simplesaurus export --format docx`, so
// it touches no browser-only API: images come in through `image`.
//
// What becomes what:
//   headings, paragraphs, bold, italic, struck, links   their Word versions
//   lists (bullets, numbers, tick boxes)                Word lists, nested
//   tables                                              Word tables
//   footnotes (citations, notes)                        Word footnotes
//   code and diagrams                                   monospaced text
//   maths                                               Word equations (word-maths.ts); its TeX where
//                                                       a formula uses something that isn't known
//   ==highlight==                                       highlighted; %%comments%% left out
//   images from this computer                           embedded, fitted to the page

import { readInk } from "./diagrams/ink";
import { inkPng } from "./diagrams/ink-png";
import { splitBlock } from "./diagrams/source-line";
import { fromMarkdown } from "mdast-util-from-markdown";
import { gfm } from "micromark-extension-gfm";
import { gfmFromMarkdown } from "mdast-util-gfm";
import { mathFromMarkdown } from "mdast-util-math";
import type { Nodes, Parents, PhrasingContent, RootContent, Root, ListItem, Table } from "mdast";
import {
  AlignmentType,
  BorderStyle,
  Document,
  ExternalHyperlink,
  FootnoteReferenceRun,
  HeadingLevel,
  ImageRun,
  LevelFormat,
  Packer,
  PageOrientation,
  Paragraph,
  ShadingType,
  Table as WordTable,
  TabStopType,
  TableLayoutType,
  TableCell,
  TableRow,
  LineRuleType,
  TextRun,
  WidthType,
  type IRunOptions,
  type ParagraphChild,
} from "docx";
import { fontById, type TextSettings } from "./text-settings";
import { mathSyntax } from "./format/maths";
import { noteKeys } from "./citestyle";
import { wordMaths } from "./word-maths";

/** An image's file, for embedding; `size`, in pixels, when it is drawn
 *  at more than its size (an add-on's drawing, made sharp for print). */
export type ImageFile = { bytes: Uint8Array; size?: { width: number; height: number } };

export interface WordOptions {
  title: string;
  /** The paper, in millimetres. */
  paper: { width: number; height: number };
  /** An image's file, from its address in the Markdown (null: left out, its
   *  description shown in its place). */
  image?: (src: string) => Promise<ImageFile | null>;
  /** Font, size, line spacing and margins asked for, over Word's defaults
   *  (WORD_TEXT). */
  text?: TextSettings;
  /** Margins in mm (top, bottom, left, right) when `text` sets none: the
   *  export's style's. */
  margins?: number[];
  /** The citation style is author-date: a source is cited in the text
   *  ("(Smith, 2024)", already written there) and listed under References
   *  at the end, with no footnote; only the writer's own notes (isNote)
   *  are footnotes. Otherwise every footnote is a Word footnote. */
  authorDate?: boolean;
}

/** What a Word file has when nothing else is asked for: Word's own
 *  defaults (Calibri 11 pt, 1.15 lines, 1 inch margins). */
export const WORD_TEXT = { font: "Calibri", size: 11, spacing: 1.15, margin: 25.4 };

// Courier New: on Windows and macOS, in Google Docs, and matched in width by
// LibreOffice's Liberation Mono; all have the box-drawing characters diagrams use.
const MONO = "Courier New";
const MATHS = "Cambria Math";
const TWIPS_PER_MM = 1440 / 25.4;
const PX_PER_MM = 96 / 25.4;
/** An entry of the References: its later lines indented (half an inch). */
const REFERENCE = { indent: { left: 720, hanging: 720 } };
const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];

// ------------------------------------------------------------- images

type ImageKind = "png" | "jpg" | "gif" | "bmp";

/** An image's kind and size in pixels, from the start of its file. */
export function imageInfo(b: Uint8Array): { type: ImageKind; width: number; height: number } | null {
  const be16 = (i: number) => (b[i] << 8) | b[i + 1];
  const be32 = (i: number) => ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
  const le16 = (i: number) => b[i] | (b[i + 1] << 8);
  const le32 = (i: number) => (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
  if (b.length > 24 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return { type: "png", width: be32(16), height: be32(20) };
  if (b.length > 10 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { type: "gif", width: le16(6), height: le16(8) };
  if (b.length > 26 && b[0] === 0x42 && b[1] === 0x4d) return { type: "bmp", width: le32(18), height: Math.abs(le32(22) | 0) };
  if (b.length > 4 && b[0] === 0xff && b[1] === 0xd8) {
    // JPEG: the size is in the first start-of-frame segment.
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { type: "jpg", width: be16(i + 7), height: be16(i + 5) };
      i += 2 + be16(i + 2);
    }
  }
  return null;
}

// ------------------------------------------------------------- building

type Style = Pick<IRunOptions, "bold" | "italics" | "strike" | "font" | "shading" | "superScript" | "size">;

interface Ctx {
  /** The footnotes, one for each place one is referred to, in order: the
   *  note's name in the Markdown. (A source cited twice is two notes with
   *  the same words: a Word footnote belongs to one place, and a second
   *  reference to it came out as a further, empty note.) */
  notes: string[];
  /** Author-date: the footnotes that are sources (no footnote is made for
   *  one), and those referred to, in order (the References). */
  sources: Set<string> | null;
  cited: Set<string>;
  definitions: Map<string, RootContent[]>;
  /** The paragraphs being made are entries of the References. */
  reference?: boolean;
  images: Map<string, ImageFile & ReturnType<typeof imageInfo>>;
  /** The width text can take, in pixels (for images). */
  textWidth: number;
  /** Ordered lists so far: each starts its own numbering. */
  lists: number;
  /** The text's size, in points. */
  size: number;
  /** The height a picture may take, in pixels. */
  textHeight: number;
}

/** The plain text under `n`. */
const textOf = (n: Nodes): string => ("value" in n ? String(n.value) : "children" in n ? n.children.map(textOf).join("") : "");

const codeShade = { type: ShadingType.CLEAR, color: "auto", fill: "F3F4F6" };

function runs(nodes: PhrasingContent[], ctx: Ctx, style: Style = {}): ParagraphChild[] {
  const out: ParagraphChild[] = [];
  for (const n of nodes) {
    switch (n.type) {
      case "text": {
        // A line break inside a paragraph is a space, as Markdown reads it.
        // Obsidian's ==highlight== is one; its %%comments%% are the
        // writer's own and are left out.
        const text = n.value.replace(/\s*\n\s*/g, " ").replace(/%%[^%]*?%%/g, "");
        text.split(/==(?=\S)([^=\n]*?\S)==/).forEach((part, i) => {
          if (part) out.push(new TextRun({ text: part, ...style, ...(i % 2 ? { highlight: "yellow" as const } : {}) }));
        });
        break;
      }
      case "strong":
        out.push(...runs(n.children, ctx, { ...style, bold: true }));
        break;
      case "emphasis":
        out.push(...runs(n.children, ctx, { ...style, italics: true }));
        break;
      case "delete":
        out.push(...runs(n.children, ctx, { ...style, strike: true }));
        break;
      case "inlineCode":
        out.push(new TextRun({ text: n.value, ...style, font: MONO, shading: codeShade }));
        break;
      case "break":
        out.push(new TextRun({ text: "", break: 1 }));
        break;
      case "link":
        // Links to the web and mail; others (within the document) as text.
        if (/^(https?:|mailto:)/i.test(n.url)) out.push(new ExternalHyperlink({ link: n.url, children: [new TextRun({ text: textOf(n), ...style, style: "Hyperlink" })] }));
        else out.push(...runs(n.children, ctx, style));
        break;
      case "image": {
        const img = ctx.images.get(n.url);
        if (img) out.push(imageRun(img, n.alt ?? "", ctx));
        else if (n.alt) out.push(new TextRun({ text: `[${n.alt}]`, ...style, italics: true }));
        break;
      }
      case "footnoteReference": {
        if (!ctx.definitions.has(n.identifier)) break;
        if (ctx.sources?.has(n.identifier)) ctx.cited.add(n.identifier);
        else out.push(new FootnoteReferenceRun(ctx.notes.push(n.identifier)));
        break;
      }
      case "inlineMath":
        out.push(wordMaths(n.value) ?? new TextRun({ text: n.value, ...style, font: MATHS, italics: true }));
        break;
      case "html":
        if (/^<br\s*\/?>$/i.test(n.value.trim())) out.push(new TextRun({ text: "", break: 1 }));
        break;
      default:
        if ("children" in n) out.push(...runs((n as Parents).children as PhrasingContent[], ctx, style));
        else if ("value" in n) out.push(new TextRun({ text: String((n as { value: string }).value), ...style }));
    }
  }
  return out;
}

function imageRun(img: ImageFile & NonNullable<ReturnType<typeof imageInfo>>, alt: string, ctx: Ctx): ImageRun {
  // At its own size (taken as 96 dots an inch), narrowed to the page.
  // (And never taller than the page has room for, with its caption.)
  const { width, height } = img.size ?? img;
  const scale = Math.min(1, ctx.textWidth / width, (ctx.textHeight * 0.86) / height);
  return new ImageRun({
    type: img.type,
    data: img.bytes,
    transformation: { width: Math.round(width * scale), height: Math.round(height * scale) },
    altText: { name: alt || "Image", description: alt, title: alt },
  });
}

/** A block of code or a diagram: one paragraph, lines kept together. */
function codeBlock(text: string, o: { font: string; italics?: boolean; center?: boolean; textWidth?: number } = { font: MONO }): Paragraph {
  const lines = text.replace(/\n+$/, "").split("\n");
  const drawing = DIAGRAM.test(text);
  // A drawing is never wrapped (a wrapped line breaks its boxes): its type
  // is made as small as its longest line needs, down to MIN_DRAWING_PT.
  // (A character of the code font is 0.6 of its size wide.)
  const longest = Math.max(1, ...lines.map((l) => [...l].length));
  const fits = o.textWidth ? ((o.textWidth / PX_PER_MM) * (72 / 25.4)) / (longest * 0.6) : CODE_PT;
  const pt = drawing ? Math.max(MIN_DRAWING_PT, Math.min(CODE_PT, Math.floor(fits * 2) / 2)) : CODE_PT;
  return new Paragraph({
    // A drawing, or a short piece of code, stays on one page; a long
    // listing carries on over the page (kept whole, it left most of a page
    // blank before it).
    keepLines: drawing || lines.length < 12,
    alignment: o.center ? AlignmentType.CENTER : undefined,
    shading: o.center ? undefined : codeShade,
    // A drawing's lines are exactly the font's own height apart, so its
    // upright strokes join from one line to the next ("single" spacing
    // leaves a gap between them).
    spacing: drawing ? { before: 120, after: 120, line: Math.round(pt * DRAWING_LINE * 20), lineRule: LineRuleType.EXACT } : { before: 120, after: 120, line: 240 },
    children: lines.map((line, i) => new TextRun({ text: line, font: o.font, size: pt * 2, italics: o.italics, break: i ? 1 : 0 })),
  });
}

/** Code's size in points; the smallest a drawing is set to fit its lines;
 *  and a drawing's line height, in sizes (Courier New's own: its box
 *  characters are drawn that tall). */
const CODE_PT = 9;
const MIN_DRAWING_PT = 5;
const DRAWING_LINE = 1.133;

/** Box-drawing characters: a block of code that has them is a drawing. */
const DIAGRAM = /[┌┐└┘│─╭╮╰╯├┤┬┴┼]/;

function blocks(nodes: RootContent[], ctx: Ctx, quote = 0): (Paragraph | WordTable)[] {
  const out: (Paragraph | WordTable)[] = [];
  const inQuote = quote
    ? { indent: { left: 567 * quote }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: "BBBBBB", space: 10 } } }
    : {};
  for (const n of nodes) {
    switch (n.type) {
      case "heading":
        out.push(new Paragraph({ heading: HEADINGS[n.depth - 1], keepNext: true, children: runs(n.children, ctx) }));
        break;
      case "paragraph": {
        // An image on its own: centred, as a figure.
        const alone = n.children.length === 1 && n.children[0].type === "image";
        out.push(new Paragraph({ ...inQuote, ...(ctx.reference ? REFERENCE : {}), alignment: alone ? AlignmentType.CENTER : undefined, keepNext: alone, children: runs(n.children, ctx) }));
        break;
      }
      case "blockquote": {
        // An Obsidian callout (> [!note] Title): its title in bold, then its text.
        const first = n.children[0];
        const text = first?.type === "paragraph" && first.children[0]?.type === "text" ? first.children[0] : null;
        const m = text ? /^\[!([A-Za-z]+)\][+-]?[ \t]*([^\n]*)\n?/.exec(text.value) : null;
        if (m && text && first?.type === "paragraph") {
          const title = m[2].trim() || m[1][0].toUpperCase() + m[1].slice(1).toLowerCase();
          const rest = [{ ...text, value: text.value.slice(m[0].length) }, ...first.children.slice(1)].filter((c) => c.type !== "text" || c.value);
          const body: RootContent[] = [...(rest.length ? [{ ...first, children: rest } as RootContent] : []), ...n.children.slice(1)];
          const inside = { indent: { left: 567 * (quote + 1) }, border: { left: { style: BorderStyle.SINGLE, size: 12, color: "BBBBBB", space: 10 } } };
          out.push(new Paragraph({ ...inside, keepNext: true, spacing: { after: 60 }, children: [new TextRun({ text: title, bold: true })] }));
          out.push(...blocks(body, ctx, quote + 1));
          break;
        }
        out.push(...blocks(n.children, ctx, quote + 1));
        break;
      }
      case "code":
        if (n.lang === "drawing") {
          // Drawn by hand: a picture of its ink (ink-png.ts), as a figure,
          // at half its size as in the app (inkSvg).
          const { source } = splitBlock(n.value);
          const bytes = inkPng(source);
          const ink = readInk(source);
          const info = imageInfo(bytes);
          if (info) {
            out.push(new Paragraph({ alignment: AlignmentType.CENTER, keepNext: true, spacing: { before: 120, after: 120 }, children: [imageRun({ bytes, ...info, width: ink.width / 2, height: ink.height / 2 }, ink.name || (ink.lines ? "Handwriting" : "Drawing"), ctx)] }));
            break;
          }
        }
        out.push(codeBlock(n.value, { font: MONO, textWidth: ctx.textWidth }));
        break;
      case "math": {
        const drawn = wordMaths(n.value);
        out.push(drawn ? new Paragraph({ alignment: AlignmentType.CENTER, spacing: { before: 120, after: 160 }, children: [drawn] }) : codeBlock(n.value, { font: MATHS, italics: true, center: true }));
        break;
      }
      case "list":
        out.push(...list(n.children, n.ordered ? ctx.lists++ : null, n.start ?? 1, 0, ctx));
        break;
      case "table":
        // (And a little room under it: a table has no spacing of its own,
        // and what follows would sit against its last rule.)
        out.push(table(n, ctx), new Paragraph({ spacing: { before: 0, after: 0, line: 160 }, children: [] }));
        break;
      case "thematicBreak":
        out.push(new Paragraph({ border: { bottom: { style: BorderStyle.SINGLE, size: 6, color: "BBBBBB", space: 1 } }, children: [] }));
        break;
      // Footnotes go at the foot of their page (Document below); front
      // matter, raw HTML and link definitions aren't shown.
      default:
        break;
    }
  }
  return out;
}

function list(items: ListItem[], instance: number | null, start: number, level: number, ctx: Ctx): (Paragraph | WordTable)[] {
  const out: (Paragraph | WordTable)[] = [];
  for (const item of items) {
    // A task: its box in place of the bullet, not after one.
    const box = item.checked === true ? "☑\t" : item.checked === false ? "☐\t" : "";
    let first = true;
    for (const child of item.children) {
      if (child.type === "list") {
        out.push(...list(child.children, child.ordered ? ctx.lists++ : null, child.start ?? 1, level + 1, ctx));
        continue;
      }
      if (child.type !== "paragraph") {
        out.push(...blocks([child], ctx));
        continue;
      }
      const children = runs(child.children, ctx);
      if (first && box) children.unshift(new TextRun(box));
      out.push(
        first
          ? new Paragraph({
              children,
              ...(box
                ? { indent: { left: 720 * (level + 1), hanging: 360 }, tabStops: [{ type: TabStopType.LEFT, position: 720 * (level + 1) }] }
                : instance === null
                  ? { bullet: { level } }
                  : { numbering: { reference: start === 1 ? "numbers" : `numbers-${start}`, level, instance } }),
            })
          : // A list item's later paragraphs: under its first, not numbered again.
            new Paragraph({ children, indent: { left: 720 * (level + 1) } }),
      );
      first = false;
    }
  }
  return out;
}

/** A table as a document sets one: rules between the rows and none between
 *  the columns, a shaded heading row that repeats on each page, rows that
 *  don't break across pages, and columns as wide as what they hold (even
 *  columns made a column of long notes wrap while one of numbers stood
 *  mostly empty). */
function table(t: Table, ctx: Ctx): WordTable {
  const align = (a: string | null | undefined) => (a === "center" ? AlignmentType.CENTER : a === "right" ? AlignmentType.RIGHT : undefined);
  const columns = Math.max(...t.children.map((r) => r.children.length), 1);
  const cells = (c: number) => t.children.map((r) => textOf(r.children[c] ?? { type: "text", value: "" }));
  // Each column's share of the width: its longest cell, within limits so
  // that one long cell doesn't squeeze the others to nothing, and never
  // less than its longest word, so that a heading isn't cut in two.
  const word = Array.from({ length: columns }, (_, c) => Math.max(3, ...cells(c).flatMap((text, r) => text.split(/\s+/).map((w) => Math.min(18, Math.ceil(w.length * (r === 0 ? 1.25 : 1)))))) + 3);
  const need = word.map((w, c) => Math.max(w, Math.min(45, Math.max(...cells(c).map((text) => text.length)) + 2)));
  const total = need.reduce((a, b) => a + b, 0);
  const widths = need.map((n) => Math.round((n / total) * ctx.textWidth * (TWIPS_PER_MM / PX_PER_MM)));
  // A table with more columns than fit at the text's size is set smaller
  // (to three quarters at most): about two characters to an em.
  const fits = (ctx.textWidth * 0.75) / (ctx.size * 0.52);
  const wordsWide = word.reduce((a, b) => a + b, 0);
  const size = wordsWide > fits ? Math.round(ctx.size * Math.max(0.75, fits / wordsWide) * 2) : undefined;
  const rule = { style: BorderStyle.SINGLE, size: 4, color: "C8CDD3" };
  const none = { style: BorderStyle.NONE, size: 0, color: "auto" };
  return new WordTable({
    width: { size: 100, type: WidthType.PERCENTAGE },
    columnWidths: widths,
    layout: TableLayoutType.FIXED,
    borders: { top: rule, bottom: rule, insideHorizontal: rule, left: none, right: none, insideVertical: none },
    rows: t.children.map(
      (row, r) =>
        new TableRow({
          tableHeader: r === 0,
          cantSplit: true,
          children: row.children.map(
            (cell, c) =>
              new TableCell({
                width: { size: widths[c], type: WidthType.DXA },
                shading: r === 0 ? { type: ShadingType.CLEAR, color: "auto", fill: "EEF1F4" } : undefined,
                margins: { top: 50, bottom: 50, left: 90, right: 90 },
                children: [new Paragraph({ alignment: align(t.align?.[c] ?? null), spacing: { before: 0, after: 0 }, children: runs(cell.children, ctx, { ...(r === 0 ? { bold: true } : {}), ...(size ? { size } : {}) }) })],
              }),
          ),
        }),
    ),
  });
}

/** Every node under `n`, depth first. */
function* walk(n: Nodes): Generator<Nodes> {
  yield n;
  if ("children" in n) for (const c of n.children) yield* walk(c);
}

/** The starting numbers ordered lists use (each needs its own numbering in Word). */
function listStarts(root: Root): Set<number> {
  const starts = new Set<number>([1]);
  for (const n of walk(root)) if (n.type === "list" && n.ordered) starts.add(n.start ?? 1);
  return starts;
}

const numbering = (start: number) => ({
  reference: start === 1 ? "numbers" : `numbers-${start}`,
  levels: Array.from({ length: 9 }, (_, level) => ({
    level,
    format: [LevelFormat.DECIMAL, LevelFormat.LOWER_LETTER, LevelFormat.LOWER_ROMAN][level % 3],
    text: `%${level + 1}.`,
    start: level === 0 ? start : 1,
    alignment: AlignmentType.START,
    style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } },
  })),
});

/** `markdown` as a Word file. */
export async function markdownToWord(markdown: string, o: WordOptions): Promise<Uint8Array> {
  // (The app's own reading of maths, not the plain extension's: a price
  // such as "$5 and $10" is text, by the dollar rule in format/maths.ts.)
  const root = fromMarkdown(markdown, { extensions: [gfm(), mathSyntax()], mdastExtensions: [gfmFromMarkdown(), mathFromMarkdown()] });
  // Footnotes, numbered in the order they're first referred to.
  const definitions = new Map<string, RootContent[]>();
  const images: Ctx["images"] = new Map();
  for (const n of walk(root)) {
    if (n.type === "footnoteDefinition") definitions.set(n.identifier, n.children);
    if (n.type === "image" && o.image && !images.has(n.url)) {
      const file = await o.image(n.url).catch(() => null);
      const info = file ? imageInfo(file.bytes) : null;
      if (file && info) images.set(n.url, { ...file, ...info } as never);
    }
  }
  const landscape = o.paper.width > o.paper.height;
  const font = fontById(o.text?.font)?.name ?? WORD_TEXT.font;
  const size = o.text?.size ?? WORD_TEXT.size;
  const spacing = o.text?.spacing ?? WORD_TEXT.spacing;
  const [top, bottom, left, right] = (o.text?.margin ? [o.text.margin, o.text.margin, o.text.margin, o.text.margin] : (o.margins ?? [WORD_TEXT.margin, WORD_TEXT.margin, WORD_TEXT.margin, WORD_TEXT.margin])).map((mm) => Math.round(mm * TWIPS_PER_MM));
  // Headings keep their size beside the text: 18, 15, 13 and 11 pt at 11 pt.
  const heading = (pt: number) => Math.round(pt * (size / WORD_TEXT.size) * 2);
  // (Names as the Markdown reader gives them: in small letters.)
  const noted = new Set([...noteKeys(markdown)].map((k) => k.toLowerCase()));
  const sources = o.authorDate ? new Set([...definitions.keys()].filter((k) => !noted.has(k))) : null;
  const ctx: Ctx = { notes: [], sources, cited: new Set(), definitions, images, textWidth: (o.paper.width * TWIPS_PER_MM - left - right) / TWIPS_PER_MM * PX_PER_MM, lists: 0, size, textHeight: ((o.paper.height * TWIPS_PER_MM - top - bottom) / TWIPS_PER_MM) * PX_PER_MM };
  const body = blocks(root.children, ctx);
  const notes: Record<number, { children: Paragraph[] }> = {};
  // (A note's own text may cite too: the list grows as it is read.)
  for (let n = 0; n < ctx.notes.length; n++) {
    const content = definitions.get(ctx.notes[n]) ?? [];
    const paras = blocks(content, ctx).filter((p): p is Paragraph => p instanceof Paragraph);
    notes[n + 1] = { children: paras.length ? paras : [new Paragraph("")] };
  }
  // Author-date: the sources cited, in alphabetical order of their entries.
  if (ctx.cited.size) {
    const text = (k: string) => [...walk({ type: "root", children: definitions.get(k) ?? [] } as Root)].map((n) => ("value" in n && typeof n.value === "string" ? n.value : "")).join("");
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, keepNext: true, children: [new TextRun("References")] }));
    for (const k of [...ctx.cited].sort((a, b) => text(a).localeCompare(text(b)))) body.push(...blocks(definitions.get(k) ?? [], { ...ctx, reference: true }));
  }
  const doc = new Document({
    title: o.title,
    creator: "Simplesaurus",
    styles: {
      default: {
        // Sizes in half points; line spacing in 240ths of a line.
        document: { run: { font, size: size * 2 }, paragraph: { spacing: { after: 160, line: Math.round(spacing * 240) } } },
        heading1: { run: { font, size: heading(18), bold: true, color: "000000" }, paragraph: { spacing: { before: 360, after: 160 } } },
        heading2: { run: { font, size: heading(15), bold: true, color: "000000" }, paragraph: { spacing: { before: 320, after: 120 } } },
        heading3: { run: { font, size: heading(13), bold: true, color: "000000" }, paragraph: { spacing: { before: 280, after: 120 } } },
        heading4: { run: { font, size: heading(11), bold: true, color: "000000" }, paragraph: { spacing: { before: 240, after: 80 } } },
        // (Word's own are small and blue.)
        heading5: { run: { font, size: heading(11), bold: true, color: "000000" }, paragraph: { spacing: { before: 200, after: 60 } } },
        heading6: { run: { font, size: heading(11), bold: true, italics: true, color: "000000" }, paragraph: { spacing: { before: 200, after: 60 } } },
        hyperlink: { run: { color: "1E6FD9", underline: {} } },
      },
    },
    numbering: { config: [...listStarts(root)].map(numbering) },
    footnotes: notes,
    sections: [
      {
        properties: {
          page: {
            // Given upright; Word turns it for landscape.
            size: {
              width: Math.round(Math.min(o.paper.width, o.paper.height) * TWIPS_PER_MM),
              height: Math.round(Math.max(o.paper.width, o.paper.height) * TWIPS_PER_MM),
              orientation: landscape ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT,
            },
            margin: { top, bottom, left, right },
          },
        },
        children: body,
      },
    ],
  });
  return new Uint8Array(await Packer.toArrayBuffer(doc));
}
