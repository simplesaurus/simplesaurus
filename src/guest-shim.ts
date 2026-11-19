// In a browser that opened a share link (/s/<token>), there is no Simplesaurus
// backend. This stands in for it before anything else loads: the few
// commands guests may use go to the host's share server, settings live in
// this browser, and everything else is politely refused.

export const guestToken: string | null = (() => {
  const m = /^\/s\/([0-9a-f]{32})\/?$/.exec(location.pathname);
  return m ? m[1] : null;
})();

const SETTINGS_KEY = "simplesaurus-guest-settings";
const ALLOWED = new Set(["cite_url", "link_images", "read_attachment"]);

if (guestToken && !(window as any).__TAURI_INTERNALS__) {
  let cb = 0;
  const callbacks = new Map<number, unknown>();
  (window as any).__TAURI_INTERNALS__ = {
    metadata: { currentWindow: { label: "guest" }, currentWebview: { windowLabel: "guest", label: "guest" } },
    transformCallback: (f: unknown) => {
      callbacks.set(++cb, f);
      return cb;
    },
    unregisterCallback: (id: number) => callbacks.delete(id),
    convertFileSrc: (p: string) => p,
    invoke: async (cmd: string, args: Record<string, unknown> = {}) => {
      if (cmd === "get_settings") {
        try {
          return JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "{}");
        } catch {
          return {};
        }
      }
      if (cmd === "save_settings") {
        try {
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(args.settings));
        } catch {
          /* private window: settings last until the tab closes */
        }
        return null;
      }
      // Opening a link: a new tab, in a browser.
      if (cmd === "plugin:opener|open_url") {
        window.open(String(args.url ?? ""), "_blank", "noopener");
        return null;
      }
      // Events and window controls: nothing to listen to, nothing to move.
      if (cmd.startsWith("plugin:")) return cmd.startsWith("plugin:event|listen") ? ++cb : null;
      if (ALLOWED.has(cmd)) {
        const r = await fetch(`/s/${guestToken}/api/${cmd}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-simplesaurus-session": (window as unknown as { __simplesaurusSession?: string }).__simplesaurusSession ?? "" },
          body: JSON.stringify(args),
        });
        if (!r.ok) throw await r.text();
        return r.json();
      }
      throw `${cmd.replace(/_/g, " ")} isn't available in a shared document`;
    },
  };
  document.documentElement.classList.add("guest");
  // A browser tab: no window frame, as a maximised window has none.
  document.documentElement.dataset.maximized = "true";
}
