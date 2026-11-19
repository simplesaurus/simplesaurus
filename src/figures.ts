// Figures: an image from a cited source, with a numbered caption and a
// credit line, as the citation styles do it (APA "From / Adapted from …",
// Chicago's credit line). Shared by the app and the `simplesaurus` command; no
// editor code here.
//
// In the file, every part a reader needs is plain Markdown, and only what
// Simplesaurus needs is hidden:
//
//   ![Request latency by cache size](https://web.archive.org/web/20261117093000id_/https://example.com/latency.png)
//
//   *Figure 2.* Request latency by cache size. Adapted from *Valkey 8.0 performance*, [^valkey]<!--cite: narrative-->.
//
//   <!-- simplesaurus:figure fig-latency source=valkey adapted original=https://example.com/latency.png -->
//
// and in the text, "As Figure 2<!--fig: fig-latency--> shows, …".
//
// The image is always the Internet Archive's copy, fixed to the moment it
// was captured: never a local file, and never the live original (which can
// change under its caption or disappear). Numbers follow the order of the
// figures and are rewritten whenever the document is saved.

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

const COMMENT_RE = /^<!--\s*simplesaurus:figure\s+([a-z0-9][a-z0-9-]*)((?:\s+[^\s>]+)*)\s*-->[ \t]*$/gm;
/** A reference to a figure in the text: "Figure 2<!--fig: fig-latency-->". */
export const REF_RE = /\bFigure\s+(\d+|\?)<!--fig:\s*([a-z0-9-]+)\s*-->/g;
/** What an author (or agent) writes to refer to a figure; becomes a REF. */
export const PLACEHOLDER_RE = /\[\[fig:\s*([a-z0-9-]+)\s*\]\]/g;
export const REF_MARKER = (id: string) => `<!--fig: ${id}-->`;

export function figureComment(m: FigureMeta): string {
  if (m.diagram) return `<!-- simplesaurus:figure ${m.id} diagram -->`;
  const original = m.original.replace(/\s/g, "%20").replace(/-->/g, "--%3E");
  return `<!-- simplesaurus:figure ${m.id} source=${m.source}${m.adapted ? " adapted" : ""} original=${original} -->`;
}

/** The figures in a file, in order, with where their comment is. */
export function figuresIn(md: string): (FigureMeta & { at: number; comment: string })[] {
  return [...md.matchAll(COMMENT_RE)].map((m) => {
    const attrs = m[2].trim().split(/\s+/).filter(Boolean);
    const get = (k: string) => attrs.find((a) => a.startsWith(`${k}=`))?.slice(k.length + 1) ?? "";
    return { id: m[1], source: get("source"), adapted: attrs.includes("adapted"), original: get("original"), diagram: attrs.includes("diagram"), at: m.index!, comment: m[0] };
  });
}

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

/** The whole figure as Markdown. The number is a placeholder until the
 *  document is renumbered (on save). */
export function figureMarkdown(meta: FigureMeta, archivedImage: string, caption: string, sourceTitle: string | null): string {
  const text = caption.trim().replace(/\.$/, "");
  const alt = text.replace(/[[\]]/g, "");
  return [
    `![${alt}](${archivedImage})`,
    `*Figure 0.* ${text}. ${creditLine(meta, sourceTitle)}`,
    figureComment(meta),
  ].join("\n\n");
}

/** A diagram's or chart's caption, to follow its drawing. */
export function diagramCaption(id: string, caption: string): string {
  return `*Figure 0.* ${caption.trim().replace(/\.$/, "")}.\n\n${figureComment({ id, source: "", adapted: false, original: "", diagram: true })}`;
}

/** The italic title of a bibliography entry ("… (2024). *Title*. Site."). */
export function entryTitle(md: string, key: string): string | null {
  const esc = key.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const entry = new RegExp(`^\\[\\^${esc}\\]:\\s*(.*)$`, "m").exec(md)?.[1] ?? "";
  return /\*([^*]+)\*/.exec(entry)?.[1]?.trim() ?? null;
}

/** Number the figures in order; rewrite each caption's "*Figure N.*" and
 *  every reference to it; turn [[fig:id]] into a reference. A reference to
 *  a figure that doesn't exist reads "Figure ?". */
export function renumberFigures(md: string): string {
  const figs = figuresIn(md);
  const num = new Map(figs.map((f, i) => [f.id, i + 1]));
  let out = md.replace(PLACEHOLDER_RE, (_, id: string) => `Figure ${num.get(id) ?? "?"}${REF_MARKER(id)}`);
  out = out.replace(REF_RE, (_, _n: string, id: string) => `Figure ${num.get(id) ?? "?"}${REF_MARKER(id)}`);
  // Each caption is the "*Figure N.*" paragraph nearest above its comment.
  for (const f of figuresIn(out).reverse()) {
    const before = out.slice(0, f.at);
    const caps = [...before.matchAll(/^\*Figure (?:\d+|\?)\.\*/gm)];
    const cap = caps[caps.length - 1];
    if (!cap) continue;
    const label = `*Figure ${num.get(f.id)}.*`;
    out = out.slice(0, cap.index!) + label + out.slice(cap.index! + cap[0].length);
  }
  return out;
}

/** For export: Simplesaurus's figure metadata out, the visible text kept. */
export function stripFigures(md: string): string {
  return md
    .replace(COMMENT_RE, "")
    .replace(/<!--fig:\s*[a-z0-9-]+\s*-->/g, "")
    .replace(/\n{3,}/g, "\n\n");
}

/** Problems for `check`: references to missing figures; figures whose
 *  image isn't an archived copy, or whose source has no entry. */
export function figureProblems(md: string): string[] {
  const figs = figuresIn(md);
  const ids = new Set(figs.map((f) => f.id));
  const out: string[] = [];
  for (const m of md.matchAll(REF_RE)) if (!ids.has(m[2])) out.push(`A reference to figure “${m[2]}” points at no figure (it reads “Figure ?”).`);
  for (const m of md.matchAll(PLACEHOLDER_RE)) if (!ids.has(m[1])) out.push(`[[fig:${m[1]}]] points at no figure.`);
  for (const f of figs) {
    if (f.diagram) continue;
    const before = md.slice(0, f.at);
    const img = [...before.matchAll(/!\[[^\]]*\]\(([^)\s]+)\)/g)].pop()?.[1];
    if (!img) out.push(`Figure “${f.id}” has no image.`);
    else if (!/^https:\/\/web\.archive\.org\/web\/\d+id_\//.test(img)) out.push(`Figure “${f.id}”'s image isn't an archived copy (${img}).`);
    if (!new RegExp(`^\\[\\^${f.source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\]:`, "m").test(md)) out.push(`Figure “${f.id}” credits [^${f.source}], which has no bibliography entry.`);
  }
  return out;
}

/** The Internet Archive's raw copy of a capture: "/web/<ts>/" -> "/web/<ts>id_/". */
export function rawArchived(snapshot: string): string {
  return snapshot.replace(/^http:/, "https:").replace(/\/web\/(\d+)(?:[a-z]{2}_)?\//, "/web/$1id_/");
}
