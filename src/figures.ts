// Figures: an image from a cited source, with a numbered caption and a
// credit line, as the citation styles do it (APA "From / Adapted from …",
// Chicago's credit line), or a diagram or chart with a caption. Shared by the
// app and the `simplesaurus` command; no editor code here.
//
// In the file, the body is plain Markdown: the image (or the drawing, in a
// ```text block), then the caption paragraph:
//
//   ![Request latency by cache size](https://web.archive.org/web/20261117093000id_/https://example.com/latency.png)
//
//   *Figure 2.* Request latency by cache size. Adapted from *Valkey 8.0 performance*, [^valkey]<!--cite: narrative-->.
//
// and in the text a link to it, "As [Figure 2](#fig-latency) shows, …". What only
// Simplesaurus needs, the figure's details, is a hidden block at the end of
// the file (format/meta.ts), one line a figure, in the figures' order:
//
//   <!-- simplesaurus:figure fig-latency 3f9a1c07 source=valkey adapted original=https://example.com/latency.png -->
//   <!-- simplesaurus:figure fig-cache-flow 0b44e2d1 diagram -->
//
// The hex number is a hash of the caption's words (captionKey: letters and
// digits only, without its "Figure N." label, citations, references to
// figures or Markdown), and is what ties the details to their caption
// (tieFigures). Simplesaurus updates it as the caption is typed. A caption
// changed in another editor no longer matches: it is still tied when it is
// where it was, between the same figures, beside the same image or drawing;
// otherwise its details are kept but tied to nothing (the figure loses its
// number until the caption is tied again, `simplesaurus figure tie`).
//
// Files from before 24 November 2026 have the details in the body, on the
// line after the caption, with no hash:
//
//   <!-- simplesaurus:figure fig-latency source=valkey adapted original=… -->
//
// They're read as before (tied to the caption above them) and written in
// the new form on the next save (figuresToEnd).
//
// The image is always the Internet Archive's copy, fixed to the moment it
// was captured: never a local file, and never the live original (which can
// change under its caption or disappear). Numbers follow the order of the
// captions and are rewritten whenever the document is saved.

import { mapProse, matchProse } from "./format/prose";

export interface FigureMeta {
  id: string;
  /** Footnote key of the source's bibliography entry. */
  source: string;
  /** Changed from the original (cropped, redrawn, part of the data). */
  adapted: boolean;
  /** The image's address on the source's site. */
  original: string;
  /** A Simplesaurus diagram or chart (the drawing above the caption), not an
   *  image: own work, so no source, image or credit line. */
  diagram?: boolean;
}

/** A figure's details, from its hidden line. `key` is null in the old form. */
export interface FigureEntry extends FigureMeta {
  key: string | null;
}

/** One figure's details line (either form), anywhere at the start of a line. */
const ENTRY_RE = /^<!--\s*simplesaurus:figure\s+([a-z0-9][a-z0-9-]*)((?:\s+[^\s>]+)*)\s*-->[ \t]*$/;
const ENTRY_LINES = /^<!--\s*simplesaurus:figure\s+[a-z0-9][a-z0-9-]*(?:\s+[^\s>]+)*\s*-->[ \t]*$/gm;
/** A reference to a figure in the text: a link to it, "[Figure 2](#fig-latency)",
 *  or in files from before 1 December 2026 "Figure 2<!--fig: fig-latency-->"
 *  (written as a link on the next save). The id is `refId(match)`. */
export const REF_RE = /\[Figure\s+(\d+|\?)\]\(#([a-z0-9-]+)\)|\bFigure\s+(\d+|\?)<!--fig:\s*([a-z0-9-]+)\s*-->/g;
export const refId = (m: RegExpMatchArray | string[]) => m[2] ?? m[4];
/** What an author (or agent) writes to refer to a figure; becomes a REF. */
export const PLACEHOLDER_RE = /\[\[fig:\s*([a-z0-9-]+)\s*\]\]/g;
/** A reference to figure `id`, numbered `n`. */
export const figureRef = (n: number | string, id: string) => `[Figure ${n}](#${id})`;
/** A caption's label in the file: "*Figure 2.*" at the start of a paragraph. */
const LABEL_MD = /^([*_])Figure (\d+|\?)\.\1/;
/** The key of details whose caption is gone (old files' captionless figures). */
const NO_CAPTION = "00000000";
const HASH = /^[0-9a-f]{8}$/;

/** A figure's hidden line. */
export function figureComment(m: FigureMeta, key: string): string {
  if (m.diagram) return `<!-- simplesaurus:figure ${m.id} ${key} diagram -->`;
  const original = m.original.replace(/\s/g, "%20").replace(/-->/g, "--%3E");
  return `<!-- simplesaurus:figure ${m.id} ${key} source=${m.source}${m.adapted ? " adapted" : ""} original=${original} -->`;
}

/** A details line's parts, or null if it isn't one. */
export function parseEntry(line: string): FigureEntry | null {
  const m = ENTRY_RE.exec(line.trim());
  if (!m) return null;
  const attrs = m[2].trim().split(/\s+/).filter(Boolean);
  const key = attrs[0] && HASH.test(attrs[0]) ? attrs.shift()! : null;
  const get = (k: string) => attrs.find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? "";
  return { id: m[1], key, source: get("source"), adapted: attrs.includes("adapted"), original: get("original"), diagram: attrs.includes("diagram") };
}

/** The same details with another key (as the caption is typed). */
export const withKey = (line: string, key: string): string => {
  const e = parseEntry(line);
  return e ? figureComment(e, key) : line;
};

// ------------------------------------------------------------ the tie

export function fnv(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  const out = (h >>> 0).toString(16).padStart(8, "0");
  return out === NO_CAPTION ? "00000001" : out;
}

/** The key of a caption's text as a reader sees it (the editor's text, or
 *  plainCaption of the file's): a hash of its letters and digits, without
 *  the "Figure N." label or [[fig:…]] placeholders. */
export function captionKey(plain: string): string {
  const words = plain
    .replace(/^\s*Figure\s+(?:\d+|\?)\.\s*/, "")
    .replace(PLACEHOLDER_RE, "")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, "");
  return fnv(words);
}

/** A caption paragraph's Markdown as a reader sees it: no comments,
 *  citations, references to figures, link targets, tags or entities. */
export function plainCaption(md: string): string {
  return md
    .replace(LABEL_MD, "")
    .replace(REF_RE, "")
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/\[\^[^\]\s]+\]/g, "")
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, "$1")
    .replace(/<\/?[A-Za-z][^>]*>/g, "")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n: string) => String.fromCodePoint(Number.parseInt(n, 16)))
    .replace(/&[A-Za-z]+;/g, " ");
}

/** What is just above a caption: an image (its address) or a drawing. */
export type Above = { image: string } | { code: true } | null;

/** Does an image address show this figure's original (or its archived copy)? */
function sameImage(url: string, original: string): boolean {
  if (!original) return true;
  const plain = (s: string) => s.replace(/%20/g, " ").replace(/--%3E/g, "-->");
  return plain(url) === plain(original) || plain(url).endsWith(`/${plain(original)}`);
}

const fits = (e: FigureEntry, above: Above) => (e.diagram ? !!above && "code" in above : !!above && "image" in above && sameImage(above.image, e.original));

/** Which caption each figure's details belong to (an index into `captions`),
 *  or null: tied to none. `old[i]` is, for details in the old form, the
 *  caption just above them in the body.
 *
 *  1. Old form: the caption above.
 *  2. The key: the k-th details with a key take the k-th free caption with
 *     that key (a caption Simplesaurus saw last).
 *  3. A caption changed elsewhere: between two figures tied in 2 (or the
 *     start or end), if as many captions are left as details, and the
 *     figures around them are in the same order, each takes the next one,
 *     but only beside its own kind of picture (a drawing, or the same image).
 *  Anything else is tied to nothing, never guessed. */
export function tieFigures(entries: FigureEntry[], captions: { key: string; above: Above }[], old: (number | null)[] = []): (number | null)[] {
  const out: (number | null)[] = entries.map(() => null);
  const taken = new Set<number>();
  entries.forEach((e, i) => {
    const c = old[i];
    if (e.key === null && c != null && !taken.has(c)) {
      out[i] = c;
      taken.add(c);
    }
  });
  const byKey = new Map<string, number[]>();
  captions.forEach((c, j) => !taken.has(j) && byKey.set(c.key, [...(byKey.get(c.key) ?? []), j]));
  const used = new Map<string, number>();
  entries.forEach((e, i) => {
    if (e.key === null) return;
    const list = byKey.get(e.key) ?? [];
    const n = used.get(e.key) ?? 0;
    if (n < list.length) {
      out[i] = list[n];
      used.set(e.key, n + 1);
      taken.add(list[n]);
    }
  });
  // 3: runs of untied details (new form, in their order) between tied ones.
  const seq = entries.map((e, i) => i).filter((i) => entries[i].key !== null);
  for (let s = 0; s < seq.length; s++) {
    if (out[seq[s]] !== null || entries[seq[s]].key === NO_CAPTION) continue;
    let e = s;
    while (e + 1 < seq.length && out[seq[e + 1]] === null) e++;
    const from = s > 0 ? out[seq[s - 1]]! : -1;
    const to = e + 1 < seq.length ? out[seq[e + 1]]! : captions.length;
    const between = Array.from({ length: Math.max(0, to - from - 1) }, (_, k) => from + 1 + k);
    if (from < to && between.length === e - s + 1 && between.every((j) => !taken.has(j))) {
      between.forEach((j, k) => {
        const i = seq[s + k];
        if (entries[i].key !== NO_CAPTION && fits(entries[i], captions[j].above)) {
          out[i] = j;
          taken.add(j);
        }
      });
    }
    s = e;
  }
  return out;
}

// ------------------------------------------------------- reading a file

export interface Block { at: number; end: number; text: string; kind: "para" | "fence" | "comment" }

/** The file's top-level blocks (paragraphs, code fences, comments), with
 *  where they are. A comment line ends a paragraph, as in CommonMark. */
export function blocksOf(md: string): Block[] {
  const out: Block[] = [];
  let at = 0;
  let cur: Block | null = null;
  let fence: string | null = null;
  const close = (end: number) => {
    if (cur) out.push({ ...cur, end, text: md.slice(cur.at, end) });
    cur = null;
  };
  for (const line of md.split("\n")) {
    const start = at;
    const end = at + line.length;
    at = end + 1;
    if (fence) {
      const m = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line);
      if (m && m[1][0] === fence[0] && m[1].length >= fence.length) {
        fence = null;
        close(end);
      }
      continue;
    }
    if (cur && (cur as Block).kind === "comment") {
      if (line.includes("-->")) close(end);
      continue;
    }
    if (!line.trim()) {
      close(start > 0 ? start - 1 : 0);
      continue;
    }
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    if (f) {
      close(start - 1);
      cur = { at: start, end, text: "", kind: "fence" };
      fence = f[1];
      continue;
    }
    if (line.startsWith("<!--")) {
      close(start - 1);
      cur = { at: start, end, text: "", kind: "comment" };
      if (line.includes("-->")) close(end);
      continue;
    }
    if (!cur) cur = { at: start, end, text: "", kind: "para" };
  }
  close(md.length);
  return out;
}

export interface Caption {
  /** The paragraph, in the file. */
  at: number;
  end: number;
  /** Its Markdown after the "*Figure N.*" label. */
  text: string;
  key: string;
  above: Above;
  /** Where the block above it starts (its picture, if `above`). */
  aboveAt: number | null;
}

export interface FigureInFile extends FigureMeta {
  number: number;
  caption: Caption;
  /** Where its details line is, and the line. */
  at: number;
  comment: string;
  old: boolean;
}

export interface Figures {
  /** Tied figures, in the captions' order (numbered). */
  figures: FigureInFile[];
  /** Details tied to no caption: kept, never numbered. */
  orphans: (FigureEntry & { at: number; comment: string })[];
  captions: Caption[];
  /** Every details line (both forms), in file order. */
  entries: (FigureEntry & { at: number; comment: string })[];
}

const IMAGE_PARA = /^!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)\s*$/;

/** The figures in a file: details (either form) tied to captions. */
export function readFigures(md: string): Figures {
  const blocks = blocksOf(md);
  const captions: Caption[] = [];
  const entries: Figures["entries"] = [];
  const old: (number | null)[] = [];
  blocks.forEach((b, i) => {
    if (b.kind === "para" && LABEL_MD.test(b.text)) {
      const prev = blocks[i - 1];
      const img = prev?.kind === "para" ? IMAGE_PARA.exec(prev.text.trim()) : null;
      const above: Above = prev?.kind === "fence" ? { code: true } : img ? { image: img[1] } : null;
      const text = b.text.replace(LABEL_MD, "").trim();
      captions.push({ at: b.at, end: b.end, text, key: captionKey(plainCaption(text)), above, aboveAt: prev ? prev.at : null });
    } else if (b.kind === "comment") {
      const e = parseEntry(b.text);
      if (!e) return;
      entries.push({ ...e, at: b.at, comment: b.text.trim() });
      // Old form: the caption above it (the nearest, in the body).
      old.push(e.key === null && captions.length ? captions.length - 1 : null);
    }
  });
  const tie = tieFigures(entries, captions, old);
  const figures = entries
    .map((e, i) => ({ e, c: tie[i] }))
    .filter((x): x is { e: Figures["entries"][number]; c: number } => x.c !== null)
    .sort((a, b) => a.c - b.c)
    .map(({ e, c }, n) => ({ id: e.id, source: e.source, adapted: e.adapted, original: e.original, diagram: e.diagram, number: n + 1, caption: captions[c], at: e.at, comment: e.comment, old: e.key === null }));
  const orphans = entries.filter((_, i) => tie[i] === null);
  return { figures, orphans, captions, entries };
}

/** The figures in a file, in order. */
export const figuresIn = (md: string): FigureInFile[] => readFigures(md).figures;

/** Every figure id in a file, tied or not (a new id must differ from all). */
export const figureIds = (md: string): string[] => readFigures(md).entries.map((e) => e.id);

/** The file with every figure's details as one line at its end, in the
 *  figures' order, each keyed by its caption as it is now; details tied to
 *  no caption keep their place among them. Old-form details move there
 *  too. Run on every save (metaToEnd). */
export function figuresToEnd(md: string): string {
  if (!md.includes("simplesaurus:figure")) return md;
  const { figures, entries } = readFigures(md);
  if (!entries.length) return md;
  const tiedAt = new Map(figures.map((f) => [f.at, f]));
  // Old-form details count after the new ones: they were never ordered.
  const order = [...entries.filter((e) => e.key !== null), ...entries.filter((e) => e.key === null)];
  const inOrder = [...figures];
  // An untied copy of a tied figure's details (both sides of a merge kept
  // the line) is the same figure: it goes.
  const same = (a: FigureMeta, b: FigureMeta) => a.id === b.id && a.source === b.source && a.adapted === b.adapted && a.original === b.original && !!a.diagram === !!b.diagram;
  const lines = order.flatMap((e) => {
    if (tiedAt.has(e.at)) {
      const f = inOrder.shift()!;
      return [figureComment(f, f.caption.key)];
    }
    return figures.some((f) => same(f, e)) ? [] : [figureComment(e, e.key ?? NO_CAPTION)];
  });
  let body = "";
  let from = 0;
  for (const e of [...entries].sort((a, b) => a.at - b.at)) {
    body += md.slice(from, e.at);
    from = e.at + e.comment.length;
    while (md[from] === " " || md[from] === "\t") from++;
  }
  body = (body + md.slice(from)).replace(/\n{3,}/g, "\n\n").trimEnd();
  return lines.length ? `${body}\n\n${lines.join("\n\n")}\n` : `${body}\n`;
}

/** For writes from the command line: details that were tied before and are
 *  tied to nothing after, when a caption went too, belonged to a deleted
 *  figure: they go with it. */
export function dropDeletedFigures(before: string, after: string): string {
  const was = new Set(readFigures(before).figures.map((f) => f.id));
  const now = readFigures(after);
  const gone = now.orphans.filter((o) => was.has(o.id));
  const lost = readFigures(before).captions.length - now.captions.length;
  if (!gone.length || lost < gone.length) return after;
  let out = after;
  for (const o of [...gone].sort((a, b) => b.at - a.at)) out = out.slice(0, o.at) + out.slice(o.at + o.comment.length);
  return out.replace(/\n{3,}/g, "\n\n");
}

/** Tie details that lost their caption to a caption tied to nothing (found
 *  by some of its text). Null if either isn't there. */
export function tieFigure(md: string, id: string, text: string): string | null {
  const r = readFigures(md);
  const orphan = r.orphans.find((o) => o.id === id);
  const tied = new Set(r.figures.map((f) => f.caption.at));
  const cap = r.captions.find((c) => !tied.has(c.at) && plainCaption(c.text).toLowerCase().includes(text.toLowerCase()));
  if (!orphan || !cap) return null;
  return md.slice(0, orphan.at) + figureComment(orphan, cap.key) + md.slice(orphan.at + orphan.comment.length);
}

// ------------------------------------------------------- writing figures

/** A short id from a caption: "Request latency by cache size" -> "fig-request-latency". */
export function figureId(caption: string, taken: string[]): string {
  const words = caption.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}\s]/gu, " ").split(/\s+/).filter((w) => w.length > 2).slice(0, 3);
  const base = `fig-${words.join("-") || "figure"}`;
  let id = base;
  for (let n = 2; taken.includes(id); n++) id = `${base}-${n}`;
  return id;
}

/** The credit line, in the words the citation styles use. The narrative
 *  citation shows the author and year in the document's citation style
 *  ("Linux Foundation (2024)", or "[3]" in IEEE). */
export function creditLine(meta: Pick<FigureMeta, "source" | "adapted">, sourceTitle: string | null): string {
  const lead = meta.adapted ? "Adapted from" : "From";
  return `${lead} ${sourceTitle ? `*${sourceTitle.replace(/\*/g, "")}*, ` : ""}[^${meta.source}]<!--cite: narrative-->.`;
}

/** The whole figure as Markdown: image, caption, then its details (which
 *  the save moves to the end of the file). The number is a placeholder
 *  until the document is renumbered (on save). */
export function figureMarkdown(meta: FigureMeta, archivedImage: string, caption: string, sourceTitle: string | null): string {
  const text = caption.trim().replace(/\.$/, "");
  const alt = text.replace(/[[\]]/g, "");
  const cap = `${text}. ${creditLine(meta, sourceTitle)}`;
  return [`![${alt}](${archivedImage})`, `*Figure 0.* ${cap}`, figureComment(meta, captionKey(plainCaption(cap)))].join("\n\n");
}

/** A diagram's or chart's caption, to follow its drawing, with its details. */
export function diagramCaption(id: string, caption: string): string {
  const cap = `${caption.trim().replace(/\.$/, "")}.`;
  return `*Figure 0.* ${cap}\n\n${figureComment({ id, source: "", adapted: false, original: "", diagram: true }, captionKey(plainCaption(cap)))}`;
}

/** The italic title of a bibliography entry ("… (2024). *Title*. Site."). */
export function entryTitle(md: string, key: string): string | null {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const entry = new RegExp(`^\\[\\^${esc}\\]:\\s*(.*)$`, "m").exec(md)?.[1] ?? "";
  return /\*([^*]+)\*/.exec(entry)?.[1]?.trim() ?? null;
}

/** Number the figures in order; rewrite each caption's "*Figure N.*" and
 *  every reference to it; turn [[fig:id]] into a reference. A reference to
 *  a figure that doesn't exist (or whose caption isn't tied) reads "Figure ?". */
export function renumberFigures(md: string): string {
  const num = new Map(figuresIn(md).map((f) => [f.id, f.number]));
  // (Not in code: an example of a reference stays as it was typed.)
  let out = mapProse(md, (t) => t.replace(PLACEHOLDER_RE, (_, id: string) => figureRef(num.get(id) ?? "?", id)).replace(REF_RE, (...m: string[]) => figureRef(num.get(refId(m)) ?? "?", refId(m))));
  for (const f of [...figuresIn(out)].reverse()) {
    const at = f.caption.at;
    out = out.slice(0, at) + out.slice(at).replace(LABEL_MD, (_m, d: string) => `${d}Figure ${f.number}.${d}`);
  }
  return out;
}

/** For export: Simplesaurus's figure metadata out, the visible text kept. */
export function stripFigures(md: string): string {
  return mapProse(md.replace(ENTRY_LINES, ""), (t) => t.replace(REF_RE, (...m: string[]) => `Figure ${m[1] ?? m[3]}`)).replace(/\n{3,}/g, "\n\n");
}

/** Problems for `check`: references to missing figures; figures whose
 *  image isn't an archived copy, or whose source has no entry; details tied
 *  to no caption. */
export function figureProblems(md: string): string[] {
  const { figures, orphans } = readFigures(md);
  const ids = new Set(figures.map((f) => f.id));
  const all = new Set([...ids, ...orphans.map((o) => o.id)]);
  const out: string[] = [];
  for (const m of matchProse(md, REF_RE)) if (!all.has(refId(m))) out.push(`A reference to figure “${refId(m)}” points at no figure (it reads “Figure ?”).`);
  for (const m of matchProse(md, PLACEHOLDER_RE)) if (!all.has(m[1])) out.push(`[[fig:${m[1]}]] points at no figure.`);
  for (const o of orphans)
    out.push(
      `Figure “${o.id}” has lost its caption (it was changed or moved outside Simplesaurus, or deleted), so it has no number. If its caption is still there, tie it again: simplesaurus figure tie <doc> ${o.id} --caption "words from the caption"; if the figure is gone, remove the line <!-- simplesaurus:figure ${o.id} … --> at the end of the file.`,
    );
  for (const f of figures) {
    if (f.diagram) continue;
    const img = f.caption.above && "image" in f.caption.above ? f.caption.above.image : null;
    if (!img) out.push(`Figure “${f.id}” has no image.`);
    else if (!/^https:\/\/web\.archive\.org\/web\/\d+id_\//.test(img)) out.push(`Figure “${f.id}”'s image isn't an archived copy (${img}).`);
    if (!new RegExp(`^\\[\\^${f.source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]:`, "m").test(md)) out.push(`Figure “${f.id}” credits [^${f.source}], which has no bibliography entry.`);
  }
  return out;
}

/** For Pandoc and Quarto (export --pandoc): each figure written as their
 *  cross-references have it (quarto.org, "Cross References"): an image as
 *  `![caption](image){#fig-id}`, a drawing as a `::: {#fig-id}` div with
 *  the caption as its last paragraph, and references as `@fig-id`. Quarto
 *  numbers them, so the "Figure N." labels go. Ids get the `fig-` prefix
 *  Quarto needs if they lack it. */
export function pandocFigures(md: string): string {
  const { figures } = readFigures(md);
  const label = (id: string) => (id.startsWith("fig-") ? id : `fig-${id}`);
  const ids = new Set(figures.map((f) => f.id));
  let out = md;
  for (const f of [...figures].sort((a, b) => b.caption.at - a.caption.at)) {
    const c = f.caption;
    const img = c.above && "image" in c.above ? c.above.image : null;
    let block: string;
    let from = c.at;
    if (img && !f.diagram && c.aboveAt !== null) {
      block = `![${c.text}](${img}){#${label(f.id)}}`;
      from = c.aboveAt;
    } else if (f.diagram && c.above && "code" in c.above && c.aboveAt !== null) {
      block = `::: {#${label(f.id)}}\n\n${md.slice(c.aboveAt, c.at).trim()}\n\n${c.text}\n\n:::`;
      from = c.aboveAt;
    } else block = `::: {#${label(f.id)}}\n\n${c.text}\n\n:::`;
    out = out.slice(0, from) + block + out.slice(c.end);
  }
  const ref = (id: string, whole: string) => (ids.has(id) ? `@${label(id)}` : whole);
  return mapProse(out, (t) => t.replace(REF_RE, (...m: string[]) => ref(refId(m), m[0])).replace(PLACEHOLDER_RE, (m, id: string) => ref(id, m)));
}

/** The Internet Archive's raw copy of a capture: "/web/<ts>/" -> "/web/<ts>id_/". */
export function rawArchived(snapshot: string): string {
  return snapshot.replace(/^http:/, "https:").replace(/\/web\/(\d+)(?:[a-z]{2}_)?\//, "/web/$1id_/");
}
