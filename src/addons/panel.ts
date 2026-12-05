// The Tools panel: beside the document, on its right, each add-on that is on
// and has a panel page (contributes.panel) draws its own page there, one tab
// an add-on.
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
import { closePanel, openPanel, panelOn } from "../side-panel";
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

let last: string | null = null;

/** Each Tools button shown while an add-on with a panel is on; the panel
 *  closed if its add-on no longer is. */
function refreshTools() {
  const all = panelAddons();
  for (const b of document.querySelectorAll<HTMLElement>(".corner-tools")) b.hidden = all.length === 0;
  const open = panelOn("right", "tools-panel");
  if (open && !all.some((a) => a.manifest.id === open.dataset.addon)) closeTools();
}
addEventListener("simplesaurus:addons-changed", refreshTools);
addEventListener("simplesaurus:settings", refreshTools);
void loadAddons().then(refreshTools);

/** Open the Tools panel on `id`'s page (the last shown, or the first). */
export async function openTools(id?: string): Promise<void> {
  const all = panelAddons();
  const addon = all.find((a) => a.manifest.id === (id ?? last)) ?? all[0];
  if (!addon?.manifest.panel) return;
  last = addon.manifest.id;
  const p = el("aside", "source-panel tools-panel");
  p.dataset.addon = addon.manifest.id;
  let stop = () => {};
  if (!openPanel("right", p, { kind: "addon", addon: addon.manifest.id }, { onClose: () => stop(), width: { key: "simplesaurus.tools.width", min: 300 } })) return;

  const head = el("header", "source-head");
  const titles = el("div", "source-titles");
  titles.append(el("div", "source-title", addon.manifest.panel.title), el("div", "source-where", addon.manifest.name));
  const close = el("button", "source-icon", "✕");
  close.title = "Close";
  close.setAttribute("aria-label", close.title);
  close.addEventListener("click", () => closeTools());
  head.append(titles, close);
  p.append(head);
  if (all.length > 1) {
    const tabs = el("nav", "tools-tabs");
    for (const a of all) {
      const t = el("button", a === addon ? "tools-tab on" : "tools-tab", a.manifest.panel!.title);
      t.title = a.manifest.name;
      t.addEventListener("click", () => void (a !== addon && openTools(a.manifest.id)));
      tabs.append(t);
    }
    p.append(tabs);
  }

  const frame = document.createElement("iframe");
  frame.className = "tools-frame";
  // Scripts and forms (their submit events; the page's policy sends no
  // form anywhere), and nothing else: no same origin, pop-ups or
  // navigating the window.
  frame.setAttribute("sandbox", "allow-scripts allow-forms");
  frame.setAttribute("referrerpolicy", "no-referrer");
  frame.title = addon.manifest.panel.title;
  p.append(frame);

  const aid = addon.manifest.id;
  const toPage = (m: unknown) => frame.contentWindow?.postMessage(m, "*");
  const onMessage = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return;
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
  retheme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme", "style", "class"] });
  stop = () => {
    removeEventListener("message", onMessage);
    unpost();
    retheme.disconnect();
  };
  frame.addEventListener("load", () => toPage(themeMessage()));
  try {
    frame.srcdoc = pageDocument(await invoke<string>("addon_panel_page", { id: aid, page: addon.manifest.panel.page }));
  } catch (e) {
    frame.remove();
    p.append(el("p", "setting-detail tools-error", `${addon.manifest.name}'s panel couldn't be shown: ${e instanceof Error ? e.message : String(e)}`));
  }
}
