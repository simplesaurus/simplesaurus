// Templates on the home page: a short strip of the likeliest ones, and a
// gallery of them all, grouped (Study, Work, Engineering, your own) and each
// saying what it is for.
//
// A built-in template names itself on a hidden line under its title,
// `<!-- simplesaurus:template name="Essay" category="Study" -->`, and its first
// italic paragraph says what it is for ("Use for … Not for …").

import { thumbnail } from "./thumb";

export interface TemplateDoc {
  id: string;
  title: string;
  head: string;
}

export interface TemplateInfo {
  name: string;
  /** "Study", "Work", "Engineering", or "Yours" for templates you made. */
  category: string;
  /** What it is for: the first sentence of its first italic paragraph (the
   *  template's own guidance, under its title). */
  useFor: string;
}

export const CATEGORIES = ["Yours", "Study", "Work", "Engineering"] as const;

export function templateInfo(t: TemplateDoc): TemplateInfo {
  const meta = /<!--\s*simplesaurus:template\s+([^>]*?)\s*-->/.exec(t.head)?.[1] ?? "";
  const attr = (k: string) => new RegExp(`${k}="([^"]*)"`).exec(meta)?.[1];
  const guide = /^\*([^*\n][^\n]*?)\*[ \t]*$/m.exec(t.head)?.[1].replace(/\s+/g, " ") ?? "";
  const useFor = /^.*?[.!?](?=\s|$)/.exec(guide)?.[0] ?? guide;
  return { name: attr("name") ?? t.title, category: attr("category") ?? "Yours", useFor };
}

// Recently used templates come first in the strip (kept in this browser).
const USED_KEY = "simplesaurus-template-use";
function used(): Record<string, number> {
  try {
    return JSON.parse(localStorage.getItem(USED_KEY) ?? "{}");
  } catch {
    return {};
  }
}
export function noteTemplateUse(id: string) {
  try {
    localStorage.setItem(USED_KEY, JSON.stringify({ ...used(), [id]: Date.now() }));
  } catch {
    /* no storage */
  }
}

/** Shown before any template has been used: one per common need. */
const FEATURED = ["essay", "lecture-notes", "meeting-notes", "memo", "project-plan", "proposal"];

/** The strip's templates: recently used, your own, then the featured ones. */
export function stripTemplates<T extends TemplateDoc>(all: T[], count = 4): T[] {
  const u = used();
  const slug = (t: T) => t.id.replace(/^Templates\//, "").replace(/\.md$/, "");
  const rank = (t: T) => (u[t.id] ? 3e15 + u[t.id] : templateInfo(t).category === "Yours" ? 2e15 : FEATURED.includes(slug(t)) ? 1e15 - FEATURED.indexOf(slug(t)) : 0);
  return [...all].sort((a, b) => rank(b) - rank(a)).slice(0, count);
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

/** Every template, grouped, with a search box. */
export function openTemplateGallery(all: TemplateDoc[], use: (id: string) => void, edit: (id: string) => void) {
  document.querySelector(".gallery-overlay")?.remove();
  const overlay = el("div", "dialog-overlay gallery-overlay");
  const dialog = el("div", "dialog template-gallery");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Templates");
  overlay.append(dialog);
  const close = () => {
    overlay.remove();
    document.removeEventListener("keydown", onKey);
  };
  const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
  document.addEventListener("keydown", onKey);
  overlay.addEventListener("mousedown", (e) => e.target === overlay && close());

  const head = el("div", "gallery-head");
  const title = el("h2", undefined, "Templates");
  const search = el("input", "gallery-search");
  search.type = "search";
  search.placeholder = "Search templates";
  const x = el("button", "gallery-close", "✕");
  x.title = "Close";
  x.addEventListener("click", close);
  head.append(title, search, x);
  const body = el("div", "gallery-body");
  dialog.append(head, body);

  const infos = all.map((t) => ({ t, info: templateInfo(t) }));
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    body.replaceChildren();
    for (const cat of CATEGORIES) {
      const items = infos
        .filter(({ info }) => info.category === cat || (cat === "Yours" && !CATEGORIES.includes(info.category as (typeof CATEGORIES)[number])))
        .filter(({ info }) => !q || `${info.name} ${info.useFor}`.toLowerCase().includes(q))
        .sort((a, b) => a.info.name.localeCompare(b.info.name));
      if (!items.length) continue;
      const section = el("section", "gallery-group");
      section.append(el("h3", undefined, cat === "Yours" ? "Your templates" : cat));
      const grid = el("div", "gallery-grid");
      for (const { t, info } of items) {
        const card = el("div", "gallery-card");
        const open = el("button", "gallery-open");
        open.title = `New document from “${info.name}”`;
        open.append(thumbnail(t.head, "thumb-template"));
        open.addEventListener("click", () => {
          close();
          use(t.id);
        });
        const text = el("div", "gallery-text");
        const nameRow = el("div", "gallery-name", info.name);
        const editBtn = el("button", "gallery-edit", "Edit");
        editBtn.title = "Edit this template";
        editBtn.addEventListener("click", () => {
          close();
          edit(t.id);
        });
        nameRow.append(editBtn);
        text.append(nameRow, el("div", "gallery-use", info.useFor.replace(/^Use (?:for|to|when) /i, (m) => m)));
        card.append(open, text);
        grid.append(card);
      }
      section.append(grid);
      body.append(section);
    }
    if (!body.childElementCount) body.append(el("p", "gallery-empty", "No templates match."));
  };
  search.addEventListener("input", draw);
  draw();
  document.body.append(overlay);
  search.focus();
}
