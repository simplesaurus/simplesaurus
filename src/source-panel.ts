// A cited source, open beside the document: from a citation's card or a
// bibliography entry. Two views:
//
// - Page: the page itself, loaded by the backend (as a browser would) and
//   shown with scripts off, so any site shows (sites that refuse to be framed
//   included) and nothing on it runs. Links followed inside stay in the panel.
// - Text: the readable text: what `simplesaurus source add` kept for it (what an
//   agent read and quoted), else extracted from the page.
//
// Private sources (Jira, internal pages added with `--private`) are only
// shown from their saved text; their addresses aren't loaded.

import { invoke } from "@tauri-apps/api/core";
import { htmlToText } from "./extract";
import { openExternal } from "./cite-preview";
import { setOpenSource } from "./references";
import { evaluatorBox } from "./source-evaluator";
import { settings } from "./settings";

type Page = { url: string; content_type: string; html: string };
type Saved = { title: string; text: string; fetched: string; private: boolean };

const WIDTH_KEY = "simplesaurus-source-width";

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls?: string, text?: string): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

const ICON = {
  close: `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  window: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3.5" y="4.5" width="17" height="15" rx="2"/><path d="M3.5 9h17"/></svg>`,
  external: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5"/></svg>`,
  back: `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M15 5l-7 7 7 7"/></svg>`,
};

/** Sites that refuse to be shown inside other pages (X-Frame-Options or
 *  frame-ancestors), so a frame of them would be blank. Not exhaustive:
 *  the big ones people cite. */
const REFUSE_FRAMES = /(^|\.)(github\.com|gitlab\.[a-z.]+|gitlab\.[^/]+|bitbucket\.org|atlassian\.net|atlassian\.com|google\.com|googleusercontent\.com|youtube\.com|microsoft\.com|office\.com|sharepoint\.com|live\.com|linkedin\.com|facebook\.com|instagram\.com|x\.com|twitter\.com|reddit\.com|stackoverflow\.com|stackexchange\.com|medium\.com|notion\.so|slack\.com|amazon\.[a-z.]+|nytimes\.com|bbc\.co\.uk|theguardian\.com|apple\.com)$/i;
export function refusesFrames(url: string): boolean {
  try {
    const h = new URL(url).hostname;
    return REFUSE_FRAMES.test(h) || /^git(lab)?\./i.test(h);
  } catch {
    return false;
  }
}

/** A Wayback Machine copy as the page was (no Wayback toolbar). */
export function rawArchiveUrl(copy: string): string {
  return copy.replace(/(web\.archive\.org\/web\/\d+)(?:[a-z]{2}_)?\//, "$1id_/");
}

const host = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return u;
  }
};

/** The page's HTML, made safe to show: no scripts at all, relative
 *  addresses resolved against where the page came from. */
function framed(html: string, base: string): string {
  const head = `<base href="${base.replace(/"/g, "&quot;")}"><meta http-equiv="Content-Security-Policy" content="script-src 'none'; object-src 'none'; frame-src 'none'">`;
  const clean = html.replace(/<script\b[\s\S]*?<\/script>/gi, "").replace(/<meta[^>]+http-equiv=["']?refresh[^>]*>/gi, "");
  return /<head[^>]*>/i.test(clean) ? clean.replace(/<head[^>]*>/i, (m) => m + head) : head + clean;
}

const escape = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Readable text as simple HTML: headings, list items, paragraphs, images. */
export function textToHtml(text: string): string {
  return text
    .split(/\n{2,}/)
    .map((block) => {
      const img = /^⟦image \d+(?:: (.*?))? · (\S+)⟧$/.exec(block.trim());
      if (img) return `<figure><img src="${escape(img[2])}" alt="${escape(img[1] ?? "")}" loading="lazy">${img[1] ? `<figcaption>${escape(img[1])}</figcaption>` : ""}</figure>`;
      const h = /^(#{1,6}) (.*)$/s.exec(block);
      if (h) return `<h${Math.min(h[1].length + 1, 6)}>${escape(h[2])}</h${Math.min(h[1].length + 1, 6)}>`;
      const lines = block.split("\n");
      if (lines.every((l) => l.startsWith("- "))) return `<ul>${lines.map((l) => `<li>${escape(l.slice(2))}</li>`).join("")}</ul>`;
      return `<p>${lines.map(escape).join("<br>")}</p>`;
    })
    .join("\n");
}

let panel: HTMLElement | null = null;
/** Stops the live view following the panel (observers). */
let liveCleanup: (() => void) | null = null;

export function closeSourcePanel() {
  setOpenSource(null);
  // The citations list shares this side of the window (citations-panel.ts).
  document.querySelector(".citations-panel")?.remove();
  if (panel) void invoke("live_hide", { close: true }).catch(() => null);
  liveCleanup?.();
  liveCleanup = null;
  panel?.remove();
  panel = null;
  document.querySelector(".editor-page")?.classList.remove("with-source");
  window.dispatchEvent(new Event("simplesaurus:panels"));
}

/** Open `url` beside the document (replacing what the panel showed). */
export async function openSourcePanel(opts: { url: string; title?: string; archived?: string | null; label?: string; back?: { label: string; run: () => void } }) {
  const body = document.querySelector<HTMLElement>(".editor-body");
  if (!body) return;
  closeSourcePanel();
  const p = el("aside", "source-panel");
  panel = p;
  try {
    const w = Number(localStorage.getItem(WIDTH_KEY));
    if (w) p.style.width = `${w}px`;
  } catch {
    /* no storage */
  }
  body.append(p);
  body.closest(".editor-page")?.classList.add("with-source");
  // Its citations in the text light up while it's open.
  setOpenSource(opts.label ?? null);

  // Resizing: drag the left edge.
  const grip = el("div", "source-grip");
  grip.addEventListener("mousedown", (e) => {
    e.preventDefault();
    const startX = e.clientX;
    const start = p.offsetWidth;
    const max = body.clientWidth - 360;
    p.classList.add("resizing");
    const move = (m: MouseEvent) => (p.style.width = `${Math.max(300, Math.min(max, start + startX - m.clientX))}px`);
    const up = () => {
      p.classList.remove("resizing");
      document.removeEventListener("mousemove", move);
      document.removeEventListener("mouseup", up);
      try {
        localStorage.setItem(WIDTH_KEY, String(p.offsetWidth));
      } catch {
        /* no storage */
      }
    };
    document.addEventListener("mousemove", move);
    document.addEventListener("mouseup", up);
  });

  const head = el("header", "source-head");
  const back = el("button", "source-icon");
  back.innerHTML = ICON.back;
  back.title = "Back";
  back.hidden = true;
  const titles = el("div", "source-titles");
  const title = el("div", "source-title", opts.title || host(opts.url));
  const where = el("div", "source-where", host(opts.url));
  titles.append(title, where);
  const ext = el("button", "source-icon");
  ext.innerHTML = ICON.external;
  ext.title = "Open in your browser";
  // A real browser window, for pages that need signing in (desktop only).
  const asGuest = document.documentElement.classList.contains("guest");
  const win = el("button", "source-icon");
  win.innerHTML = ICON.window;
  win.title = "Open in a Simplesaurus window (sign in there once; it's remembered)";
  win.hidden = asGuest;
  const close = el("button", "source-icon");
  close.innerHTML = ICON.close;
  close.title = "Close";
  close.addEventListener("click", closeSourcePanel);
  head.append(back, titles, win, ext, close);
  // Opened from the citations list: a way back to it.
  if (opts.back) {
    const to = el("button", "source-back-list", `‹ ${opts.back.label}`);
    to.title = `Back to ${opts.back.label.toLowerCase()}`;
    to.addEventListener("click", opts.back.run);
    head.prepend(to);
  }

  const bar = el("div", "source-bar");
  const tabs = el("div", "segmented source-tabs");
  // Live: the site itself (desktop). Copy: fetched, scripts off. Text: readable text.
  const liveTab = el("button", undefined, "Live");
  liveTab.title = "The site itself: scripts run, and you can sign in";
  const pageTab = el("button", undefined, "Copy");
  pageTab.title = "A copy of the page, with nothing on it running";
  const textTab = el("button", undefined, "Text");
  tabs.append(liveTab, pageTab, textTab);
  const which = el("div", "segmented source-which");
  const liveBtn = el("button", undefined, "Current");
  const archBtn = el("button", undefined, "Archived");
  which.append(liveBtn, archBtn);
  which.hidden = !opts.archived;
  const note = el("span", "source-note");
  bar.append(tabs, which, note);

  const view = el("div", "source-view");
  p.append(grip, head, bar, view);
  // Settings → Local AI → Source evaluator.
  if (settings.aiSourceEvaluator && !document.documentElement.classList.contains("guest")) {
    const box = evaluatorBox(() => currentUrl);
    box.classList.add("source-eval");
    p.insertBefore(box, view);
  }

  // ------------------------------------------------------------- state
  let mode: "live" | "page" | "text" = asGuest ? "page" : "live";
  let useArchive = false;
  let current: Page | null = null;
  let currentUrl = opts.url;
  const history: string[] = [];
  const saved = await invoke<Saved | null>("saved_source", { url: opts.url }).catch(() => null);
  if (panel !== p) return;
  const privateSource = !!saved?.private;
  if (saved?.title) title.textContent = saved.title;

  const select = () => {
    liveTab.setAttribute("aria-selected", String(mode === "live"));
    pageTab.setAttribute("aria-selected", String(mode === "page"));
    textTab.setAttribute("aria-selected", String(mode === "text"));
    liveBtn.setAttribute("aria-selected", String(!useArchive));
    archBtn.setAttribute("aria-selected", String(useArchive));
    back.hidden = !history.length;
  };
  // The page being looked at: in Live, wherever its links have led.
  const shownUrl = async () => (mode === "live" ? await invoke<string | null>("live_url").catch(() => null) : null) ?? (useArchive && opts.archived ? opts.archived : currentUrl);
  ext.addEventListener("click", async () => void openExternal(await shownUrl()));
  const openWindow = (url: string) => invoke("open_source_window", { url }).catch(() => openExternal(url));
  win.addEventListener("click", async () => void openWindow(await shownUrl()));

  // ------------------------------------------------------------ live
  // A browser view laid over the panel's view area; it sits above the
  // page, so it steps aside while a menu or dialog is open.
  const area = () => {
    const r = view.getBoundingClientRect();
    return { x: r.left, y: r.top, width: Math.max(1, r.width), height: Math.max(1, r.height) };
  };
  const covered = () => !!document.querySelector(".dialog-overlay, .menu, .gallery-overlay");
  const follow = () => {
    if (mode !== "live" || panel !== p) return;
    if (covered()) void invoke("live_hide", { close: false });
    else void invoke("live_bounds", area());
  };
  const ro = new ResizeObserver(follow);
  ro.observe(view);
  const mo = new MutationObserver(follow);
  mo.observe(document.body, { childList: true });
  window.addEventListener("resize", follow);
  liveCleanup = () => {
    ro.disconnect();
    mo.disconnect();
    window.removeEventListener("resize", follow);
  };
  const showLive = async () => {
    const target = useArchive && opts.archived ? opts.archived : currentUrl;
    note.textContent = "The site itself";
    const holder = el("div", "source-loading", "Opening the page…");
    view.replaceChildren(holder);
    try {
      await invoke("live_open", { url: target, ...area() });
      if (covered()) void invoke("live_hide", { close: false });
    } catch {
      // Not on this system: the copy instead.
      liveTab.hidden = true;
      mode = "page";
      void draw();
    }
  };

  const message = (text: string, actions: [string, () => void][] = []) => {
    const m = el("div", "source-message");
    m.append(el("p", undefined, text));
    for (const [label, run] of actions) {
      const b = el("button", "secondary", label);
      b.addEventListener("click", run);
      m.append(b);
    }
    view.replaceChildren(m);
  };

  const load = async (): Promise<Page | null> => {
    const target = useArchive && opts.archived && currentUrl === opts.url ? rawArchiveUrl(opts.archived) : currentUrl;
    if (current && (current as Page & { from?: string }).from === target) return current;
    view.replaceChildren(el("div", "source-loading", "Loading…"));
    try {
      const page = await invoke<Page>("fetch_page", { url: target });
      (page as Page & { from?: string }).from = target;
      current = page;
      return page;
    } catch (e) {
      current = null;
      const actions: [string, () => void][] = [["Open in your browser", () => void openExternal(target)]];
      if (opts.archived && !useArchive) actions.unshift(["Try the archived copy", () => ((useArchive = true), void draw())]);
      if (saved?.text && mode === "page") actions.unshift(["Show the saved text", () => ((mode = "text"), void draw())]);
      message(`${e}`, actions);
      return null;
    }
  };

  const showText = (text: string, label: string) => {
    note.textContent = label;
    const article = el("article", "source-text");
    article.innerHTML = textToHtml(text);
    article.addEventListener("click", (e) => {
      const a = (e.target as HTMLElement).closest("a");
      if (a) {
        e.preventDefault();
        void openExternal(a.href);
      }
    });
    view.replaceChildren(article);
  };

  const draw = async () => {
    select();
    note.textContent = "";
    if (mode === "live") return showLive();
    void invoke("live_hide", { close: false }).catch(() => null);
    const original = currentUrl === opts.url;
    if (mode === "text" && saved?.text && original && !useArchive) {
      return showText(saved.text, `Saved ${saved.fetched.slice(0, 10)}${privateSource ? " · private" : ""}`);
    }
    if (privateSource && original) {
      mode = "text";
      select();
      if (saved?.text) return showText(saved.text, `Saved ${saved.fetched.slice(0, 10)} · private`);
      return message("This is a private source, so Simplesaurus doesn't load its address.", [["Open in your browser", () => void openExternal(currentUrl)]]);
    }
    // In a browser (a shared document's guest): the site itself, in a frame;
    // there is no app here to fetch pages.
    if (asGuest) {
      const target = useArchive && opts.archived && original ? rawArchiveUrl(opts.archived) : currentUrl;
      // Sites known to refuse being shown in other pages: say so at once.
      if (refusesFrames(target)) {
        return message(`${host(target)} doesn't allow its pages to be shown inside other pages, so it can't appear here.`, [["Open it in a new tab", () => void openExternal(target)]]);
      }
      // Others usually show. A page can't tell when one refused, so the way
      // out is a small link, not a warning on every page.
      note.replaceChildren("Not showing? ");
      const tab = el("button", "source-note-link", "Open in a new tab");
      tab.addEventListener("click", () => void openExternal(target));
      note.append(tab);
      const frame = el("iframe", "source-frame");
      frame.setAttribute("sandbox", "allow-scripts allow-same-origin allow-popups allow-forms");
      frame.setAttribute("referrerpolicy", "no-referrer");
      frame.src = target;
      view.replaceChildren(frame);
      return;
    }
    const page = await load();
    if (!page || panel !== p) return;
    // A sign-in page instead of the source: the panel can't sign in.
    if (/\/(users\/)?(sign_?in|login|signin|sso|auth)(\b|\/|\?|$)/i.test(new URL(page.url).pathname + "/") || /<title>[^<]*(sign in|log in|login)[^<]*<\/title>/i.test(page.html.slice(0, 4000))) {
      return message("This page needs you to sign in, which this panel can't do (it shows a copy of the page, with nothing on it running). Open it in a Simplesaurus window: sign in there once, and it's remembered.", [
        ["Open in a Simplesaurus window", () => void openWindow(currentUrl)],
        ["Open in your browser", () => void openExternal(currentUrl)],
      ]);
    }
    if (!page.html) {
      return message(
        page.content_type.includes("pdf") ? "This source is a PDF, which can't be shown here." : `This source is ${page.content_type || "a file"}, which can't be shown here.`,
        [["Open in your browser", () => void openExternal(page.url)]],
      );
    }
    if (mode === "text") {
      const { text } = htmlToText(page.html, page.url);
      return showText(text || "No readable text found on this page.", useArchive ? "From the archived copy" : "From the page");
    }
    note.textContent = useArchive && original ? "Archived copy, scripts off" : "Scripts off";
    const frame = el("iframe", "source-frame");
    // No scripts; same origin only so the panel can catch link clicks.
    frame.setAttribute("sandbox", "allow-same-origin");
    frame.srcdoc = framed(page.html, page.url);
    frame.addEventListener("load", () => {
      const doc = frame.contentDocument;
      doc?.addEventListener("click", (e) => {
        const a = (e.target as HTMLElement).closest?.("a[href]") as HTMLAnchorElement | null;
        if (!a) return;
        e.preventDefault();
        const href = a.href;
        if (!/^https?:/.test(href)) return;
        // Same page, another part of it: scroll there.
        const here = new URL(page.url);
        const to = new URL(href);
        if (to.hash && to.origin + to.pathname === here.origin + here.pathname) {
          doc.getElementById(decodeURIComponent(to.hash.slice(1)))?.scrollIntoView();
          return;
        }
        if ((e as MouseEvent).ctrlKey || (e as MouseEvent).metaKey) return void openExternal(href);
        history.push(currentUrl);
        currentUrl = href;
        where.textContent = host(href);
        void draw();
      });
    });
    view.replaceChildren(frame);
  };

  back.addEventListener("click", () => {
    const prev = history.pop();
    if (!prev) return;
    currentUrl = prev;
    where.textContent = host(prev);
    void draw();
  });
  liveTab.addEventListener("click", () => ((mode = "live"), void draw()));
  pageTab.addEventListener("click", () => ((mode = "page"), void draw()));
  textTab.addEventListener("click", () => ((mode = "text"), void draw()));
  liveBtn.addEventListener("click", () => ((useArchive = false), (currentUrl = opts.url), (history.length = 0), void draw()));
  archBtn.addEventListener("click", () => ((useArchive = true), (currentUrl = opts.url), (history.length = 0), void draw()));
  if (asGuest) {
    textTab.hidden = true;
    liveTab.hidden = true;
  }
  if (privateSource) {
    // Saved text first; Live still works, as you browsing the site yourself.
    if (mode === "live") mode = "text";
    pageTab.disabled = true;
    pageTab.title = "Private sources are shown from their saved text";
    which.hidden = true;
  }
  void draw();
}
