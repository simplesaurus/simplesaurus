// What a panel page's frame is given (panel.ts): a policy of its own, the
// bridge to its add-on (simplesaurus.ask, simplesaurus.onPost), then the
// add-on's page. No DOM here, so it can be tested on its own.

/** The window's colours a panel page is given, as CSS variables of the same
 *  names. `--on-accent` is for words on an `--accent` or `--danger` fill. */
export const PANEL_COLOURS = ["--text", "--muted", "--bg", "--surface", "--border", "--accent", "--on-accent", "--hover", "--danger", "--warning", "--suggest"] as const;

/** Those colours, read from the window's own tokens (`token` gives one's
 *  value). A panel's `--bg` is the window's `--app-bg`, which is behind it. */
export const panelColours = (token: (name: string) => string): Record<string, string> => Object.fromEntries(PANEL_COLOURS.map((v) => [v, token(v === "--bg" ? "--app-bg" : v).trim()]));

/** The policy the page runs under, on top of the window's. */
export const PAGE_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'";

/** What the page gets before its own scripts: `simplesaurus.ask` and `onPost`. */
const BRIDGE = `(() => {
  let n = 0;
  const waiting = new Map();
  const listeners = [];
  addEventListener("message", (e) => {
    if (e.source !== parent) return;
    const m = e.data || {};
    if (m.kind === "answer" && waiting.has(m.id)) {
      const [ok, fail] = waiting.get(m.id);
      waiting.delete(m.id);
      if (m.error !== undefined) fail(new Error(m.error)); else ok(m.data);
    } else if (m.kind === "post") for (const f of listeners) f(m.data);
    else if (m.kind === "theme") {
      const r = document.documentElement;
      r.dataset.theme = m.theme;
      for (const [k, v] of Object.entries(m.vars)) r.style.setProperty(k, v);
    }
  });
  Object.defineProperty(window, "simplesaurus", { value: Object.freeze({
    ask: (data) => new Promise((ok, fail) => { const id = ++n; waiting.set(id, [ok, fail]); parent.postMessage({ kind: "ask", id, data }, "*"); }),
    onPost: (f) => { listeners.push(f); },
  }) });
})();`;

/** The frame's document: the policy, the bridge, then the add-on's page. */
export function pageDocument(page: string): string {
  return `<!DOCTYPE html><meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}"><script>${BRIDGE}</script>${page.replace(/^﻿?\s*<!DOCTYPE[^>]*>/i, "")}`;
}
