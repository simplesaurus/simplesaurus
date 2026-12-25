// Markdown for where it's going. Every renderer reads plain paragraphs,
// lists, emphasis, links and code; past that they differ. Each setting below
// turns one thing Simplesaurus writes into something the target can show,
// and each target (TARGETS) is the settings it needs, which a person can
// still change one by one. Shared by the Export window and
// `simplesaurus export --for <target>`.
//
// What the targets render (checked 25 November 2026):
//   Discord   support.discord.com/hc/articles/210298617: headings # to ###,
//             lists, quotes, code, masked links; no tables, footnotes,
//             images, task lists, horizontal lines or maths.
//   Confluence  through `sj page-create` (pulldown-cmark to Confluence's
//             format): tables, task lists and code come through; footnotes
//             and maths don't, and images on this computer aren't uploaded.
//             Its code font has no box-drawing characters (diagrams/ascii.ts).
//   Slack     Markdown pasted into a message is formatted (reported from
//             late October 2026; not typed, only pasted): headings, lists,
//             links, code blocks (```diff in red and green) and tables as
//             real tables. No footnotes, maths, task boxes or images in
//             the text. Its code font shows diagrams' lines as they are.
//   Obsidian, GitHub, GitLab, VS Code: everything Simplesaurus writes.

import { plainDiagrams } from "../diagrams/ascii";
import { mathSpans } from "./maths";
import { splitFrontMatter } from "./meta";

export interface Compat {
  /** Figures and references to them as Pandoc and Quarto write them (figures.ts pandocFigures). */
  pandoc: boolean;
  /** Citations as [@key], with the sources as data (csl.ts pandocCitations). */
  citeKeys: boolean;
  /** Diagrams drawn with . ' - | > (diagrams/ascii.ts). */
  plainDiagrams: boolean;
  /** Each table row a list item: "**first cell**: Column: cell; …". */
  tablesAsLists: boolean;
  /** Footnotes as a References list at the end: numbered, with [1] in the
   *  text; in author-date styles, the in-text citation alone and the list
   *  unnumbered. */
  footnotesAsList: boolean;
  /** $maths$ and $$ blocks as code, TeX and all. */
  mathsAsCode: boolean;
  /** Images as links (from this computer: their description, in brackets). */
  imagesAsLinks: boolean;
  /** Headings below level 3 as bold lines; horizontal lines left out. */
  shallowHeadings: boolean;
  /** Level 1 and 2 headings as a line of text with a row of = or - under
   *  it (the older, "setext" form: reStructuredText's look). */
  underlinedHeadings: boolean;
  /** - [ ] and - [x] as ☐ and ☑. */
  plainTasks: boolean;
  /** Front matter (YAML properties) left out. */
  noFrontMatter: boolean;
  /** Add-ons' blocks as web links to their pictures, where the add-on has
   *  one (addons/export-blocks.ts); otherwise as their text drawings. */
  addonLinks: boolean;
}

export type Target = "standard" | "obsidian" | "confluence" | "slack" | "discord" | "pandoc";

const NONE: Compat = { pandoc: false, citeKeys: false, plainDiagrams: false, tablesAsLists: false, footnotesAsList: false, mathsAsCode: false, imagesAsLinks: false, shallowHeadings: false, underlinedHeadings: false, plainTasks: false, noFrontMatter: false, addonLinks: false };
/** Where web pictures show: add-ons' blocks go as links to theirs. */
const SHOWN: Compat = { ...NONE, addonLinks: true };

export const TARGETS: { id: Target; name: string; hint: string; compat: Compat }[] = [
  { id: "standard", name: "Standard Markdown", hint: "GitHub, GitLab, VS Code and most Markdown tools: written as it is.", compat: SHOWN },
  { id: "obsidian", name: "Obsidian", hint: "Reads everything: footnotes, maths, tables, front matter, wikilinks and callouts.", compat: SHOWN },
  { id: "confluence", name: "Confluence", hint: "Through sj page-create or pasted: diagrams in plain characters, references as a list, maths as code.", compat: { ...SHOWN, plainDiagrams: true, footnotesAsList: true, mathsAsCode: true, imagesAsLinks: true, noFrontMatter: true } },
  { id: "slack", name: "Slack", hint: "Pasted into a message: tables stay tables; references as a list, tick boxes as ☐ ☑, maths as code, images as links.", compat: { ...SHOWN, footnotesAsList: true, mathsAsCode: true, imagesAsLinks: true, plainTasks: true, noFrontMatter: true } },
  { id: "discord", name: "Discord", hint: "No tables, footnotes, images or deep headings; a message holds 2,000 characters.", compat: { ...NONE, plainDiagrams: true, tablesAsLists: true, footnotesAsList: true, mathsAsCode: true, imagesAsLinks: true, shallowHeadings: true, plainTasks: true, noFrontMatter: true } },
  { id: "pandoc", name: "Pandoc or Quarto", hint: "Citations as [@key] with their sources as data, and figures marked {#fig-id}: Pandoc or Quarto numbers and styles them.", compat: { ...SHOWN, pandoc: true, citeKeys: true } },
];

export const COMPAT_KEYS = Object.keys(NONE) as (keyof Compat)[];

/** The target whose settings these are, if any. */
export const targetOf = (c: Compat): Target | null => TARGETS.find((t) => COMPAT_KEYS.every((k) => t.compat[k] === c[k]))?.id ?? null;

export const compatFor = (t: Target): Compat => ({ ...(TARGETS.find((x) => x.id === t)?.compat ?? NONE) });

// ------------------------------------------------------------ the parts

/** The file's lines, each marked whether it's in a fenced code block
 *  (fences included): those are left alone. */
export function lines(md: string): { text: string; code: boolean }[] {
  let fence: string | null = null;
  return md.split("\n").map((text) => {
    if (fence === null) {
      const m = /^ {0,3}(`{3,}|~{3,})/.exec(text);
      if (m) fence = m[1];
      return { text, code: !!m };
    }
    if (new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \t]*$`).test(text)) fence = null;
    return { text, code: true };
  });
}

/** Apply `f` to the text of a line outside inline code (`…`). */
const outsideCode = (line: string, f: (s: string) => string) => line.split(/(`+[^`]*`+)/).map((part, i) => (i % 2 ? part : f(part))).join("");

export const TABLE_ROW = /^\s*\|.*\|\s*$/;
export const DELIMITER = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;
export const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, "|"));

/** Each table a list: "- **first**: Second column: x; Third column: y". */
function tablesAsLists(md: string): string {
  const ls = lines(md);
  const out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (l.code || !TABLE_ROW.test(l.text) || !ls[i + 1] || ls[i + 1].code || !DELIMITER.test(ls[i + 1].text)) {
      out.push(l.text);
      continue;
    }
    const head = cells(l.text);
    i += 2;
    while (i < ls.length && !ls[i].code && TABLE_ROW.test(ls[i].text)) {
      const row = cells(ls[i].text);
      const first = row[0] ? `**${row[0].replace(/^\*\*(.*)\*\*$/, "$1")}**` : "";
      const rest = row.slice(1).map((c, j) => (head.length > 2 && head[j + 1] ? `${head[j + 1]}: ${c}` : c)).filter((c) => c.trim());
      out.push(`- ${[first, rest.join("; ")].filter(Boolean).join(": ")}`);
      i++;
    }
    i--;
  }
  return out.join("\n");
}

/** Footnotes as a References list at the end. */
function footnotesAsList(md: string, authorDate: boolean): string {
  const ls = lines(md);
  const defs = new Map<string, string>();
  const body: string[] = [];
  for (const l of ls) {
    const m = l.code ? null : /^\[\^([^\]\s]+)\]:[ \t]*(.*)$/.exec(l.text);
    if (m) defs.set(m[1], m[2]);
    else body.push(l.text);
  }
  if (!defs.size) return md;
  const order: string[] = [];
  const marked = lines(body.join("\n")).map((l) =>
    l.code
      ? l.text
      : outsideCode(l.text, (s) =>
          s.replace(/\[\^([^\]\s]+)\]/g, (all, key: string) => {
            if (!defs.has(key)) return all;
            if (!order.includes(key)) order.push(key);
            return authorDate ? "" : `[${order.indexOf(key) + 1}]`;
          }),
        ),
  );
  for (const key of defs.keys()) if (!order.includes(key)) order.push(key);
  const entries = order.map((k) => defs.get(k)!);
  const list = authorDate ? [...entries].sort((a, b) => a.localeCompare(b)).map((e) => `- ${e}`) : entries.map((e, i) => `${i + 1}. ${e}`);
  return `${marked.join("\n").trimEnd()}\n\n**References**\n\n${list.join("\n")}\n`;
}

/** Maths as code: $x$ as `$x$`, a $$ block as a ```latex block. */
function mathsAsCode(md: string): string {
  const ls = lines(md);
  const out: string[] = [];
  for (let i = 0; i < ls.length; i++) {
    const l = ls[i];
    if (!l.code && /^\s*\$\$\s*$/.test(l.text)) {
      const end = ls.findIndex((x, j) => j > i && !x.code && /^\s*\$\$\s*$/.test(x.text));
      if (end > 0) {
        out.push("```latex", ...ls.slice(i + 1, end).map((x) => x.text), "```");
        i = end;
        continue;
      }
    }
    out.push(
      l.code
        ? l.text
        : outsideCode(l.text, (s) => {
            let r = "";
            let at = 0;
            for (const m of mathSpans(s)) {
              r += s.slice(at, m.from) + "`" + s.slice(m.from, m.to) + "`";
              at = m.to;
            }
            return r + s.slice(at);
          }),
    );
  }
  return out.join("\n");
}

const IMAGE = /!\[([^\]]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g;

/** Images as links; one from this computer as its description. */
const imagesAsLinks = (md: string) =>
  lines(md)
    .map((l) => (l.code ? l.text : outsideCode(l.text, (s) => s.replace(IMAGE, (_all, alt: string, src: string) => (/^(https?:)?\/\//.test(src) ? `[${alt || "Image"}](${src})` : `[Image: ${alt || src}]`)))))
    .join("\n");

/** Headings # to ### as they are, deeper ones bold; horizontal lines out. */
const shallowHeadings = (md: string) =>
  lines(md)
    .flatMap((l) => {
      if (l.code) return [l.text];
      const h = /^ {0,3}#{4,6}[ \t]+(.*?)[ \t#]*$/.exec(l.text);
      // A heading with no words goes; one that is only stars has them
      // escaped, or the bold would read as a horizontal line ("**" + "*" +
      // "**") and be taken out by making the export ready a second time.
      if (h) return h[1] ? [`**${/^\*+$/.test(h[1]) ? h[1].replace(/\*/g, "\\*") : h[1]}**`] : [];
      return /^ {0,3}([-*_])([ \t]*\1){2,}[ \t]*$/.test(l.text) ? [] : [l.text];
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

/** What would start another kind of block at the start of a line: as a
 *  heading's words over an underline it is escaped, or the line would be
 *  read as a list, a quote or a heading of the other form. */
const asPlainLine = (text: string) => text.replace(/^(\d+)([.)])(?=\s|$)/, "$1\\$2").replace(/^([-+*>#])/, "\\$1");

/** # and ## headings as their words over a row of = or -, as long as the
 *  words. Deeper headings have no such form and stay as they are; so does
 *  one whose words can't be a plain line (a table row, a code fence, HTML,
 *  a row of marks). */
const underlinedHeadings = (md: string) => {
  const out: string[] = [];
  for (const l of lines(md)) {
    const h = l.code ? null : /^ {0,3}(#{1,2})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/.exec(l.text);
    const words = h?.[2] ?? "";
    if (!h || !words || /^(?:`{3,}|~{3,}|\||<|\[[^\]]*\]:)/.test(words) || /^([-=*_])(?:[ \t]*\1)*$/.test(words)) {
      out.push(l.text);
      continue;
    }
    // A line of text just above would become part of the heading.
    if (out.length && out[out.length - 1]!.trim()) out.push("");
    out.push(asPlainLine(words), (h[1] === "#" ? "=" : "-").repeat(Math.max(3, [...words].length)));
  }
  return out.join("\n");
};

const plainTasks = (md: string) =>
  lines(md)
    .map((l) => (l.code ? l.text : l.text.replace(/^(\s*(?:[-*+]|\d+[.)])\s+)\[([ xX])\]\s/, (_a, lead: string, x: string) => `${lead}${x === " " ? "☐" : "☑"} `)))
    .join("\n");

/** Clean Markdown (format/meta.ts cleanMarkdown) for a target. `pandoc` and
 *  `citeKeys` are applied before: they need the hidden details of the
 *  figures and the sources. */
export function forTarget(md: string, c: Partial<Compat>, o: { authorDate?: boolean } = {}): string {
  // The front matter stays as it is (or goes): the rest works on the body.
  const { front, body } = splitFrontMatter(md);
  let out = body;
  if (c.tablesAsLists) out = tablesAsLists(out);
  if (c.footnotesAsList) out = footnotesAsList(out, !!o.authorDate);
  if (c.mathsAsCode) out = mathsAsCode(out);
  if (c.imagesAsLinks) out = imagesAsLinks(out);
  if (c.shallowHeadings) out = shallowHeadings(out);
  if (c.underlinedHeadings) out = underlinedHeadings(out);
  if (c.plainTasks) out = plainTasks(out);
  if (c.plainDiagrams) out = plainDiagrams(out);
  return front && !c.noFrontMatter ? front + out : out.replace(/^\n+/, "");
}

/** The settings that would change this Markdown: the rest needn't be shown. */
export function applies(md: string): Set<keyof Compat> {
  const s = new Set<keyof Compat>(["pandoc", "citeKeys"]);
  for (const k of COMPAT_KEYS) if (!s.has(k) && forTarget(md, { [k]: true }, { authorDate: false }) !== md) s.add(k);
  return s;
}
