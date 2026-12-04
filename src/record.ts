// A recorded session: everything done in the window and how long the
// screen took to answer, for finding what is slow on a slow computer
// (scripts/slow-pc.sh runs the app as one and sets SIMPLESAURUS_RECORD;
// main.ts loads this file only then).
//
// Each line has the time of day and one thing:
//   press button.tool-button "Export" · queued 4 ms · screen answered in 212 ms
//   command read_doc took 840 ms
//   stall 460 ms
//   screen: editor-page
//   opened: dialog "Settings"
// "queued" is how long the input waited before the window got to it;
// "screen answered" is from then to the next frame drawn. What is typed
// into a document is never recorded: a character is "a character".
// Lines are kept in memory and handed to the backend every two seconds, in
// one command, so the record costs the session next to nothing.

import { invoke, onInvoke } from "./invoke-timing";

const EVERY = 2000;
/** A frame this late is a stall worth a line (the freeze log's is 300 ms). */
const STALL = 100;
const TICK = 50;

const lines: string[] = [];

const two = (n: number) => String(n).padStart(2, "0");
function say(text: string) {
  const d = new Date();
  lines.push(`${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}.${String(d.getMilliseconds()).padStart(3, "0")} ${text}`);
}

/** What was pressed or typed in: the element, its classes, and for a
 *  control its name. Never a document's text. */
export function describe(t: EventTarget | null): string {
  if (!(t instanceof Element)) return "window";
  const cls = typeof t.className === "string" ? t.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
  const where = t.closest(".ProseMirror") ? " in document" : t.closest(".dialog") ? " in dialog" : t.closest(".menu") ? " in menu" : "";
  const control = t.closest("button, [role=button], [role=radio], [role=tab], a, label, .doc-card, .template-card, input, select");
  let name = "";
  if (control && !t.closest(".ProseMirror")) {
    const titled = control.querySelector(".doc-title, .template-name span");
    name = (control.getAttribute("aria-label") || control.getAttribute("title") || (titled ?? control).textContent || "").trim().replace(/\s+/g, " ").slice(0, 40);
    // A document's or a folder's own name is the user's: only that it was one.
    if (control.matches(".doc-card, .template-card, .folder-tab") || control instanceof HTMLInputElement || control instanceof HTMLSelectElement) name = "";
  }
  return `${t.tagName.toLowerCase()}${cls ? "." + cls : ""}${name ? ` "${name}"` : ""}${where}`;
}

/** A key as it is recorded: shortcuts and named keys by name, a character
 *  typed as "a character". */
export function keyName(e: { key: string; ctrlKey: boolean; altKey: boolean; metaKey: boolean; shiftKey: boolean }): string {
  const typed = e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey;
  if (typed) return "a character";
  return [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.metaKey && "Meta", e.shiftKey && e.key.length > 1 && "Shift", e.key.length === 1 ? e.key.toUpperCase() : e.key].filter(Boolean).join("+");
}

function input(e: Event) {
  const got = performance.now();
  // How long it waited for the window (both clocks start with the page).
  const queued = Math.max(0, got - e.timeStamp);
  const what = e instanceof KeyboardEvent ? `key ${keyName(e)}` : e.type === "pointerdown" ? "press" : e.type;
  const on = describe(e.target);
  requestAnimationFrame(() =>
    setTimeout(() => say(`${what} on ${on}${queued > 20 ? ` · queued ${Math.round(queued)} ms` : ""} · screen answered in ${Math.round(performance.now() - got)} ms`)),
  );
}

/** What is on screen: the app's screens that aren't parked behind another. */
function screen(): string {
  const shown = [...(document.getElementById("app")?.children ?? [])].filter((c) => !c.classList.contains("parked"));
  return shown.map((c) => (typeof c.className === "string" ? c.className.trim().split(/\s+/)[0] : c.tagName.toLowerCase())).join(" + ") || "nothing";
}

/** Start recording. */
export function record() {
  say(`recording: window ${innerWidth}×${innerHeight}, ${navigator.hardwareConcurrency} processors seen, ${navigator.userAgent}`);
  setInterval(() => lines.length && void invoke("record_note", { lines: lines.splice(0) }).catch(() => {}), EVERY);
  window.addEventListener("pagehide", () => lines.length && void invoke("record_note", { lines: lines.splice(0) }).catch(() => {}));

  for (const type of ["keydown", "pointerdown", "paste", "drop"]) window.addEventListener(type, input, { capture: true, passive: true });
  // A turn of the wheel is many events: the first of each run.
  let wheeled = 0;
  window.addEventListener("wheel", (e) => (e.timeStamp - wheeled > 500 && input(e), (wheeled = e.timeStamp)), { capture: true, passive: true });

  const QUIET = new Set(["record_note", "freeze_note", "launch_mark"]);
  onInvoke((cmd, ms, failed) => QUIET.has(cmd) || say(`command ${cmd} ${failed ? "failed after" : "took"} ${Math.round(ms)} ms`));

  // The window's thread busy: a timer that should tick every 50 ms, late.
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    const late = now - last - TICK;
    last = now;
    if (!document.hidden && late >= STALL && late < 120_000) say(`stall ${Math.round(late)} ms`);
  }, TICK);

  // Screens, and what opens over them.
  let on = "";
  const screens = () => on !== (on = screen()) && say(`screen: ${on}`);
  screens();
  const app = document.getElementById("app");
  if (app) new MutationObserver(screens).observe(app, { childList: true, attributes: true, attributeFilter: ["class"], subtree: false });
  const over = (n: Node) => (n instanceof Element && n.matches(".dialog-overlay, .menu, .toast") ? n : null);
  const named = (e: Element) => {
    const kind = e.matches(".menu") ? "menu" : e.matches(".toast") ? "toast" : "dialog";
    const name = kind === "dialog" ? e.querySelector("[role=dialog]")?.getAttribute("aria-label") || e.querySelector("h2, h3")?.textContent || "" : "";
    return `${kind}${name ? ` "${name.trim().slice(0, 40)}"` : ""}`;
  };
  new MutationObserver((changes) => {
    for (const c of changes) {
      c.addedNodes.forEach((n) => over(n) && say(`opened: ${named(over(n)!)}`));
      c.removedNodes.forEach((n) => over(n) && say(`closed: ${named(over(n)!)}`));
    }
  }).observe(document.body, { childList: true });
}
