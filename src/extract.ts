// The readable text of a web page: used by `simplesaurus source add` (what an
// agent reads) and by the source panel's Text view. Plain string work, no
// DOM, so it runs in Node and in the app alike.

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", copy: "©" };
export const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) : ENTITIES[e.toLowerCase()] ?? m,
  );

export interface SourceImage { url: string; alt: string }

const attr = (tag: string, name: string) => decode(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag)?.slice(1).find((v) => v !== undefined) ?? "");

/** An <img>'s best address: the largest srcset candidate, else src (or a
 *  lazy-loading data-src), made absolute. Data URIs and tracking pixels are
 *  skipped. */
export function imageUrl(tag: string, base: string): string | null {
  const set = attr(tag, "srcset") || attr(tag, "data-srcset");
  let src = attr(tag, "src") || attr(tag, "data-src");
  if (set) {
    const best = set.split(",").map((c) => c.trim().split(/\s+/)).map(([u, w]) => [u, parseFloat(w) || 1] as const).sort((a, b) => b[1] - a[1])[0];
    if (best?.[0]) src = best[0];
  }
  if (!src || src.startsWith("data:")) return null;
  if (Number(attr(tag, "width")) === 1 || Number(attr(tag, "height")) === 1) return null;
  try {
    const u = new URL(src, base);
    // Tracking parameters aren't part of the image's address.
    for (const k of [...u.searchParams.keys()]) if (/^utm_|^fbclid$|^gclid$/.test(k)) u.searchParams.delete(k);
    return u.href;
  } catch {
    return null;
  }
}

/** The readable text of an HTML page: the article (or main content), with
 *  headings and list items marked, navigation and scripts dropped. */
export function htmlToText(html: string, base = ""): { title: string; text: string; images: SourceImage[] } {
  const title = decode(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "").replace(/\s+/g, " ").trim();
  let h = html.replace(/<!--[\s\S]*?-->/g, "");
  for (const tag of ["script", "style", "noscript", "svg", "template", "iframe", "form", "nav", "header", "footer", "aside"]) {
    h = h.replace(new RegExp(`<${tag}\\b[\\s\\S]*?<\\/${tag}>`, "gi"), " ");
  }
  const pick = /<article\b[\s\S]*<\/article>/i.exec(h)?.[0] ?? /<main\b[\s\S]*<\/main>/i.exec(h)?.[0] ?? /<body\b[\s\S]*<\/body>/i.exec(h)?.[0] ?? h;
  // Each image becomes a marker where it appears, so a reader sees figures
  // in context with their captions; `simplesaurus figure add` takes the number.
  const images: SourceImage[] = [];
  const withImages = base
    ? pick.replace(/<img\b[^>]*>/gi, (tag) => {
        const url = imageUrl(tag, base);
        if (!url) return " ";
        let n = images.findIndex((i) => i.url === url) + 1;
        if (!n) n = images.push({ url, alt: attr(tag, "alt").replace(/\s+/g, " ").trim() });
        return `\n\n⟦image ${n}${images[n - 1].alt ? `: ${images[n - 1].alt}` : ""} · ${url}⟧\n\n`;
      })
    : pick;
  const text = withImages
    .replace(/<h([1-6])\b[^>]*>/gi, (_m, n: string) => `\n\n${"#".repeat(Number(n))} `)
    .replace(/<\/h[1-6]>/gi, "\n\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|tr|table|ul|ol|blockquote|pre|dd|dt|figure)>/gi, "\n\n")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, "");
  const clean = decode(text)
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text: clean, images };
}
