// Freezes of the window's script thread, logged to freeze.log in builds
// made on this computer, not in releases (src-tauri freeze_log.rs, which
// also watches the backend's main thread).
//
// A timer ticks every 100 ms; a tick more than 300 ms late means the thread
// was busy (a script, or the page's layout or drawing). Each freeze is logged
// with what started it, when that's known: the input that arrived during it
// (its handler ran then), the commands started or still waiting, and the
// last input before it. Every command slower than 300 ms is logged too,
// since a slow one that isn't async holds up the backend's main thread.

import { invoke, timeInvokes } from "./invoke-timing";

const TICK = 100;
const FREEZE = 300;

type Call = { cmd: string; at: number; size: number };
type Input = { what: string; at: number };

const pending = new Set<Call>();
const started: Call[] = [];
const inputs: Input[] = [];
let note: (text: string) => void = () => {};

/** Where an event happened, briefly: the element and its classes. */
function describe(t: EventTarget | null): string {
  if (!(t instanceof Element)) return "window";
  const cls = typeof t.className === "string" ? t.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
  const near = t.closest(".milkdown") ? " in editor" : t.closest("dialog, .overlay, [role=dialog]") ? " in dialog" : "";
  return `${t.tagName.toLowerCase()}${cls ? "." + cls : ""}${near}`;
}

function remember(e: Event) {
  let what = e.type;
  if (e instanceof KeyboardEvent) what += ` ${[e.ctrlKey && "Ctrl", e.altKey && "Alt", e.metaKey && "Meta", e.shiftKey && "Shift", e.key].filter(Boolean).join("+")}`;
  inputs.push({ what: `${what} on ${describe(e.target)}`, at: performance.now() });
  if (inputs.length > 10) inputs.shift();
}

/** A rough size of a command's arguments, in characters. */
function sizeOf(args: unknown): number {
  try {
    return args === undefined ? 0 : JSON.stringify(args)?.length ?? 0;
  } catch {
    return -1;
  }
}

/** Time every command (all callers' imports come through invoke-timing.ts). */
function timeCommands() {
  timeInvokes((cmd, args, run) => {
    if (cmd === "freeze_note") return run();
    const call: Call = { cmd, at: performance.now(), size: sizeOf(args) };
    pending.add(call);
    started.push(call);
    if (started.length > 50) started.shift();
    const done = () => {
      pending.delete(call);
      const ms = performance.now() - call.at;
      if (ms > FREEZE) note(`slow command ${cmd} ${Math.round(ms)} ms (args ${call.size} chars)`);
    };
    const p = run();
    p.then(done, done);
    return p;
  });
}

function heartbeat() {
  let last = performance.now();
  let hidden = document.hidden;
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) hidden = true;
  });
  setInterval(() => {
    const now = performance.now();
    const late = now - last - TICK;
    const from = last;
    last = now;
    // A hidden window's timers are slowed on purpose; a huge gap is sleep.
    if (hidden || document.hidden) {
      hidden = document.hidden;
      return;
    }
    if (late < FREEZE || late > 120_000) return;
    const during = inputs.filter((i) => i.at > from).map((i) => i.what);
    const before = inputs.filter((i) => i.at <= from).at(-1);
    const began = started.filter((c) => c.at > from).map((c) => c.cmd);
    const waiting = [...pending].filter((c) => c.at <= from).map((c) => `${c.cmd} (${Math.round(now - c.at)} ms)`);
    const parts = [`window script thread frozen ${Math.round(late)} ms`];
    if (during.length) parts.push(`input during: ${during.join(", ")}`);
    else if (before) parts.push(`last input ${Math.round(from - before.at)} ms before: ${before.what}`);
    if (began.length) parts.push(`commands started: ${began.join(", ")}`);
    if (waiting.length) parts.push(`still waiting: ${waiting.join(", ")}`);
    parts.push(`view: ${document.title || "?"}; ${document.getElementsByTagName("*").length} elements`);
    note(parts.join(" · "));
  }, TICK);
}

/** Start watching, if this build logs freezes. */
export async function watchForFreezes() {
  const on = await invoke<boolean>("freeze_watch").catch(() => false);
  if (!on) return;
  timeCommands();
  note = (text) => void invoke("freeze_note", { text }).catch(() => {});
  for (const type of ["keydown", "pointerdown", "wheel", "paste", "drop", "input"]) {
    window.addEventListener(type, remember, { capture: true, passive: true });
  }
  heartbeat();
}
