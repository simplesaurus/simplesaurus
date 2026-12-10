import { headingsIn, plainHeading, slugs } from "./headings";
import { withoutFrontMatter } from "./format/meta";

export interface LinkPreview { title: string; excerpt: string }
export function excerptFor(id: string, text: string, anchor: string | null): LinkPreview {
  const md = withoutFrontMatter(text).replace(/\r\n/g, "\n");
  const hs = headingsIn(md);
  const first = hs[0]?.level === 1 ? hs[0] : null;
  let title = first ? plainHeading(first.text) : id.split("/").pop()!;
  let body = first ? md.slice(first.end) : md;
  if (anchor?.startsWith("^")) {
    const re = /(?:^|[ \t]+)\^([\w-]+)[ \t]*$/gm;
    const match = [...md.matchAll(re)].find(m => m[1] === anchor.slice(1));
    if (!match) body = "Block not found.";
    else { const before = md.slice(0, match.index).trimEnd(); body = before.slice(before.lastIndexOf("\n\n") + (before.includes("\n\n") ? 2 : 1)); }
  } else if (anchor) {
    const names = hs.map(h => plainHeading(h.text));
    const ids = slugs(names);
    const i = names.findIndex((n, j) => n.toLowerCase() === anchor.toLowerCase() || ids[j] === anchor.toLowerCase());
    const heading = hs[i];
    if (!heading) body = "Heading not found.";
    else {
      title += ` › ${names[i]}`;
      body = md.slice(heading.end, hs.slice(i + 1).find(h => h.level <= heading.level)?.at);
    }
  }
  body = body.trim();
  return { title, excerpt: body.length > 600 ? body.slice(0, 599) + "…" : body || "No text to preview." };
}

type Lookup = (link: string, wiki: boolean) => Promise<LinkPreview | null>;
export function hoverDocLinks(root: HTMLElement, lookup: Lookup, isLocal: (href: string) => boolean) {
  let current: HTMLElement | null = null, card: HTMLElement | null = null, timer = 0, generation = 0;
  const clear = () => { generation++; current = null; window.clearTimeout(timer); card?.remove(); card = null; };
  const enter = (e: Event) => {
    const el = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-doc-link],a[href]") : null;
    if (el === current) return;
    clear();
    const wiki = el?.dataset.docLink !== undefined;
    const link = el?.dataset.docLink ?? el?.getAttribute("href");
    if (!el || !link || (!wiki && !isLocal(link))) return;
    current = el;
    const seq = generation;
    timer = window.setTimeout(async () => {
      const result = await lookup(link, wiki).catch(() => null);
      if (!result || generation !== seq || !el.isConnected) return;
      card = document.createElement("aside"); card.className = "cite-card doc-link-preview"; card.setAttribute("role", "tooltip");
      const label = document.createElement("strong"), excerpt = document.createElement("div");
      label.textContent = result.title; excerpt.textContent = result.excerpt;
      card.append(label, excerpt); document.body.append(card);
      const r = el.getBoundingClientRect();
      card.style.left = `${Math.max(8, Math.min(r.left, innerWidth - card.offsetWidth - 8))}px`;
      card.style.top = `${r.bottom + card.offsetHeight + 8 < innerHeight ? r.bottom + 4 : Math.max(8, r.top - card.offsetHeight - 4)}px`;
    }, 450);
  };
  const leave = (e: MouseEvent | FocusEvent) => { if (!(e.relatedTarget instanceof Node && current?.contains(e.relatedTarget))) clear(); };
  root.addEventListener("mouseover", enter); root.addEventListener("mouseout", leave);
  root.addEventListener("focusin", enter); root.addEventListener("focusout", leave);
  window.addEventListener("scroll", clear, true); root.addEventListener("keydown", clear);
  return () => { clear(); root.removeEventListener("mouseover", enter); root.removeEventListener("mouseout", leave); root.removeEventListener("focusin", enter); root.removeEventListener("focusout", leave); window.removeEventListener("scroll", clear, true); root.removeEventListener("keydown", clear); };
}
