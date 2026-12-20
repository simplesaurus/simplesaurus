// The Tools panel: beside the document, on its right, each add-on that is on
// and has a panel page (contributes.panel) draws its own page there, one tab
// an add-on. A page is made when first looked at and then kept until the
// panel closes: turning to another add-on's hides it, with what was typed in
// it and the answers it is waiting for. **Show together** stacks them all.
//
// The page runs in a sandboxed frame: scripts, but no same origin (it can't
// reach this window, its storage or the app's commands), and a policy of
// its own on top of the window's: no network, nothing loaded from outside
// the page. So it is one self-contained HTML file. What it can do is ask its
// own add-on, whose program has the network and the permissions it was
// given when turned on (protocol.ts):
//
//   In the page                          The add-on
//   await simplesaurus.ask(data)    ->   panel/message { data } -> answer
//   simplesaurus.onPost(f)          <-   panel/post { data } (a notification)
//
// Data goes through as JSON. The page gets the window's colours as CSS
// variables (--text, --muted, --bg, --surface, --border, --accent, --font)
// and data-theme="light" | "dark" on its <html>.

import type { Addon } from "./host";
import { addonHost, currentTheme, loadAddons } from "./app";
import { el } from "../ui";
import { closePanel, openPanel, panelOn, turnPanel } from "../side-panel";
import { invoke } from "@tauri-apps/api/core";
import { pageDocument } from "./panel-page";

/** As JSON allows: what goes between the page and its add-on. */
const plain = (v: unknown): unknown => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

const VARS = ["--text", "--muted", "--bg", "--surface", "--border", "--accent", "--hover"] as const;
function themeMessage() {
  const style = getComputedStyle(document.documentElement);
  const vars: Record<string, string> = Object.fromEntries(VARS.map((v) => [v, style.getPropertyValue(v).trim()]));
  vars["--font"] = getComputedStyle(document.body).fontFamily;
  return { kind: "theme", theme: currentTheme(), vars };
}

/** The add-ons, turned on, that have a panel. */
export const panelAddons = (): Addon[] => addonHost.on().filter((a) => a.manifest.panel);

export const isToolsOpen = () => !!panelOn("right", "tools-panel");

export function closeTools() {
  if (isToolsOpen()) closePanel("right");
}

/** The add-on last turned to, and whether the pages are shown together:
 *  both as they were when the panel is opened again. */
let last: string | null = null;
const TOGETHER = "simplesaurus.tools.together";
let together = false;
try {
  together = localStorage.getItem(TOGETHER) === "true";
} catch {
  /* no storage: one at a time */
}

/** The open panel: its pages by add-on, and how to draw it again when the
 *  add-ons that are on change. */
let shown: { pages: Map<string, Page>; draw: () => void } | null = null;

/** Each Tools button shown while an add-on with a panel is on; the open
 *  panel without the pages of add-ons that no longer are, and closed when
 *  that leaves none. */
function refreshTools() {
  const all = panelAddons();
  for (const b of document.querySelectorAll<HTMLElement>(".corner-tools")) b.hidden = all.length === 0;
  if (!isToolsOpen()) return;
  if (all.length === 0) closeTools();
  else shown?.draw();
}
addEventListener("simplesaurus:addons-changed", refreshTools);
addEventListener("simplesaurus:settings", refreshTools);
void loadAddons().then(refreshTools);

/** One add-on's page in the panel. */
interface Page {
  box: HTMLElement;
  stop: () => void;
}

function makePage(addon: Addon): Page {
  const aid = addon.manifest.id;
  const panel = addon.manifest.panel!;
  const box = el("section", "tools-page");
  box.dataset.addon = aid;
  box.setAttribute("aria-label", panel.title);
  // (Its name, seen only while the pages are shown together.)
  box.append(el("div", "tools-page-name", panel.title));
  const frame = document.createElement("iframe");
  frame.className = "tools-frame";
  // Scripts and forms (their submit events; the page's policy sends no
  // form anywhere), and nothing else: no same origin, pop-ups or
  // navigating the window.
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.title = panel.title;
  box.append(frame);

  const toPage = (m: unknown) => frame.contentWindow?.postMessage(m, "*");
  const onMessage = (e: MessageEvent) => {
    // Only from this add-on's own page: with several open, each is answered
    // by its own add-on.
    if (!frame.contentWindow || e.source !== frame.contentWindow) return;
    const m = (e.data ?? {}) as { kind?: unknown; id?: unknown; data?: unknown };
    if (m.kind !== "ask" || typeof m.id !== "number") return;
    const qid = m.id;
    addonHost.panelAsk(aid, plain(m.data)).then(
      (data) => toPage({ kind: "answer", id: qid, data: plain(data) }),
      (err) => toPage({ kind: "answer", id: qid, error: err instanceof Error ? err.message : String(err) }),
    );
  };
  addEventListener("message", onMessage);
  const unpost = addonHost.onPanelPost(aid, (data) => toPage({ kind: "post", data: plain(data) }));
  const retheme = new MutationObserver(() => toPage(themeMessage()));
  retheme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "data-skin", "style", "class"] });
  frame.addEventListener("load", () => toPage(themeMessage()));
  invoke<string>("addon_panel_page", { id: aid, page: panel.page }).then(
    (html) => void (frame.srcdoc = pageDocument(html)),
    (e) => {
      frame.remove();
      box.append(el("p", "setting-detail tools-error", `${addon.manifest.name}'s panel couldn't be shown: ${e instanceof Error ? e.message : String(e)}`));
    },
  );
  return {
    box,
    stop: () => {
      removeEventListener("message", onMessage);
      unpost();
      retheme.disconnect();
    },
  };
}

/** Open the Tools panel on `id`'s page (the last shown, or the first), or
 *  turn it there if it is open. */
export function openTools(id?: string): void {
  const all = panelAddons();
  const addon = all.find((a) => a.manifest.id === (id ?? last)) ?? all[0];
  if (!addon) return;
  if (shown && isToolsOpen()) {
    last = addon.manifest.id;
    return shown.draw();
  }
  last = addon.manifest.id;
  const p = el("aside", "source-panel tools-panel");
  const pages = new Map<string, Page>();
  const stop = () => {
    for (const page of pages.values()) page.stop();
    pages.clear();
    shown = null;
  };
  if (!openPanel("right", p, { kind: "addon", addon: last }, { onClose: stop, width: { key: "simplesaurus.tools.width", min: 300 } })) return;

  const head = el("header", "source-head");
  const title = el("div", "source-title");
  const where = el("div", "source-where");
  const titles = el("div", "source-titles");
  titles.append(title, where);
  const both = el("button", "tools-together");
  both.addEventListener("click", () => {
    together = !together;
    try {
      localStorage.setItem(TOGETHER, String(together));
    } catch {
      /* not remembered */
    }
    draw();
  });
  const close = el("button", "source-icon", "✕");
  close.title = "Close";
  close.setAttribute("aria-label", close.title);
  close.addEventListener("click", () => closeTools());
  head.append(titles, both, close);
  const tabs = el("nav", "tools-tabs");
  const stack = el("div", "tools-pages");
  p.append(head, tabs, stack);

  const draw = () => {
    const on = panelAddons();
    const now = on.find((a) => a.manifest.id === last) ?? on[0];
    if (!now) return;
    last = now.manifest.id;
    p.dataset.addon = last;
    turnPanel("right", { kind: "addon", addon: last });
    const all = together && on.length > 1;
    title.textContent = all ? "Tools" : now.manifest.panel!.title;
    where.textContent = all ? on.map((a) => a.manifest.name).join(", ") : now.manifest.name;
    both.hidden = on.length < 2;
    both.textContent = all ? "Show one" : "Show together";
    both.title = all ? "Show one add-on's page at a time" : "Show every add-on's page, one under another";
    tabs.hidden = on.length < 2 || all;
    tabs.replaceChildren(
      ...on.map((a) => {
        const t = el("button", a === now ? "tools-tab on" : "tools-tab", a.manifest.panel!.title);
        t.title = a.manifest.name;
        if (a === now) t.setAttribute("aria-current", "page");
        t.addEventListener("click", () => openTools(a.manifest.id));
        return t;
      }),
    );
    // An add-on turned off takes its page with it. The others are never
    // moved or made again: a frame put elsewhere loads afresh.
    for (const [id, page] of pages) {
      if (on.some((a) => a.manifest.id === id)) continue;
      page.stop();
      page.box.remove();
      pages.delete(id);
    }
    for (const [i, a] of on.entries()) {
      const aid = a.manifest.id;
      const seen = all || a === now;
      if (seen && !pages.has(aid)) {
        const page = makePage(a);
        pages.set(aid, page);
        stack.append(page.box);
      }
      const box = pages.get(aid)?.box;
      if (!box) continue;
      box.hidden = !seen;
      box.style.order = String(i);
    }
    stack.classList.toggle("together", all);
  };
  shown = { pages, draw };
  draw();
}
