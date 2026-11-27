// Simplesaurus draws its own window frame: the system title bar is off
// (tauri.conf.json: decorations false, transparent true), so the window can
// have rounded corners all round and controls that match the app.
// On macOS the system's frame stays (tauri.macos.conf.json: its title bar
// laid over the app's top bar, with the traffic lights at the left): a
// transparent window there needs Tauri's private macOS API.

import { getCurrentWindow } from "@tauri-apps/api/window";

const win = () => getCurrentWindow();

const ICONS = {
  minimize: `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M3.5 8h9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  maximize: `<svg viewBox="0 0 16 16" width="14" height="14"><rect x="3.5" y="3.5" width="9" height="9" rx="1.5" fill="none" stroke="currentColor" stroke-width="1.4"/></svg>`,
  restore: `<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.3"><rect x="3" y="5.5" width="7.5" height="7.5" rx="1.3"/><path d="M5.5 3.5h5.5a1.5 1.5 0 0 1 1.5 1.5v5.5"/></svg>`,
  close: `<svg viewBox="0 0 16 16" width="14" height="14"><path d="M4.5 4.5l7 7M11.5 4.5l-7 7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>`,
};

let maximized = false;

/** The system draws the frame and its buttons (macOS). */
export const nativeFrame = () => "__TAURI_INTERNALS__" in window && /Macintosh|Mac OS X/.test(navigator.userAgent);

/** Minimise / maximise / close, for the right-hand end of a top bar. */
export function windowControls(): HTMLElement {
  const box = document.createElement("div");
  box.className = "window-controls";
  if (nativeFrame()) return box;
  const make = (name: keyof typeof ICONS, title: string, run: () => void) => {
    const b = document.createElement("button");
    b.className = `wc wc-${name}`;
    b.title = title;
    b.setAttribute("aria-label", title);
    b.innerHTML = ICONS[name];
    b.addEventListener("click", run);
    return b;
  };
  const max = make(maximized ? "restore" : "maximize", maximized ? "Restore" : "Maximise", () => void win().toggleMaximize());
  max.classList.add("wc-max");
  box.append(make("minimize", "Minimise", () => void win().minimize()), max, make("close", "Close", () => void win().close()));
  return box;
}

function syncMaximized(value: boolean) {
  maximized = value;
  document.documentElement.dataset.maximized = String(value);
  document.querySelectorAll<HTMLButtonElement>(".wc-max").forEach((b) => {
    b.innerHTML = value ? ICONS.restore : ICONS.maximize;
    b.title = value ? "Restore" : "Maximise";
  });
}

/** Resize handles along the edges and corners, and maximise tracking. */
export function installWindowFrame() {
  // Not in a browser (the preview, or a guest of a shared document).
  if (!("__TAURI_INTERNALS__" in window) || document.documentElement.classList.contains("guest")) return;
  if (nativeFrame()) {
    document.documentElement.dataset.frame = "native";
    return;
  }
  const edges = [
    ["n", "North"], ["s", "South"], ["e", "East"], ["w", "West"],
    ["ne", "NorthEast"], ["nw", "NorthWest"], ["se", "SouthEast"], ["sw", "SouthWest"],
  ] as const;
  for (const [cls, dir] of edges) {
    const handle = document.createElement("div");
    handle.className = `resize-handle resize-${cls}`;
    handle.addEventListener("mousedown", (e) => {
      if (e.button !== 0 || maximized) return;
      e.preventDefault();
      void win().startResizeDragging(dir);
    });
    document.body.append(handle);
  }
  const refresh = async () => syncMaximized(await win().isMaximized());
  void refresh();
  void win().onResized(() => void refresh());
  // Like GTK/Firefox, the frame's shadow is lighter while the window is in
  // the background.
  document.documentElement.dataset.focused = "true";
  void win().onFocusChanged(({ payload }) => (document.documentElement.dataset.focused = String(payload)));
}
