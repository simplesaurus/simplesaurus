// The developer views: what the app is doing inside, written over the
// window as plain text, for people working on Simplesaurus itself. Each is
// off unless switched on in Settings → Developers:
//
//   Layout transitions  the layout machine's state (src/layout/). Beside
//            each button, the event it sends and what that would change,
//            for every event the machine would act on now. In the corner:
//            the layout before, the event that changed it, the layout now,
//            the events with no button of their own, and what was refused.
//   Content  in the corner: what the layout needs loaded, and the
//            scheduler drawn (src/content-driver.ts): its places for
//            loads, its tasks and where each has got to, its last slices
//            as a strip of bars, and the tasks that ended last.
//   Speed    in the corner: frames a second and the longest gap between
//            two, the size of the page, memory, and the slowest commands
//            to the Native app.
//
// They are in the page and not windows of the layout: they show the
// layout, so showing them must not change it. They have no background and
// can't be pressed: clicks go through to the app.
//
// They cost nothing while off: nothing listens to the layout or watches
// the scheduler, no command is timed and no frame is counted until one is
// shown. On, the text is
// written once a second and when the layout changes.

import { contentPicture, contentStats, watchContent } from "./content-driver";
import type { Seen } from "./content/scheduler";
import { commandTimes, countCommands } from "./invoke-timing";
import { layoutNow, onLayout, refusals } from "./layout-driver";
import { describeEvent, describeLayout, nextFrom, type Next } from "./layout-describe";
import type { LayoutEvent } from "./layout/events";
import type { Layout } from "./layout/layout";
import { keyOf, needs } from "./layout/needs";
import { settings } from "./settings";

/** The controls that send a layout event: [what finds the control, the
 *  event's kind, which of its kind]. The app sends events from a few
 *  shared places (ui.ts, side-panel.ts), so which button leads to which
 *  is written here. An event with no control listed, or whose control
 *  isn't on screen, is listed in the corner. */
const CONTROLS: [string, string, string][] = [
  ['button[title^="Simplesaurus documentation"]', "openGuide", ""],
  [".doc-card.guide-card", "openGuide", ""],
  ['.app-bar-end button[title="Settings"], .doc-bar button[title="Settings"]', "openWindow", "settings"],
  [".wc-close", "closeRequested", ""],
  ['.band-actions button[title^="Bring in"]', "openMenu", "import"],
  ['.band-actions button:not([title^="Bring in"])', "newDocument", "template"],
  ['.template-open[title="New blank document"]', "newDocument", "document"],
  ['.template-open[title^="Every template"]', "openWindow", "templates"],
  [".sort-button", "openMenu", "sort"],
  [".folder-tab.all", "chooseTab", "all"],
  ['.folder-tab[title^="Documents not in a folder"]', "chooseTab", "new"],
  [".doc-card:not(.guide-card)", "openDocument", "library"],
  ['.doc-card button[title="More actions"]', "openMenu", "documentCard"],
  [".trash-bin", "showTrash", ""],
  ['.doc-bar button[title="Back to documents"]', "back", ""],
  [".word-count", "openWindow", "wordCount"],
  ["button.doc-name", "openMenu", "documentName"],
  [".claude-button", "openMenu", "claude"],
  ['.doc-bar button[title^="Add a citation"]', "openWindow", "cite"],
  ['.doc-bar button[title^="Insert a box-drawing"]', "openWindow", "diagram"],
  [".mode-button", "openMenu", "mode"],
  ['.doc-bar button[title="Page layout"]', "openMenu", "pageLayout"],
  ['.doc-bar button[title^="Write or draw"]', "openMenu", "drawing"],
  [".share-button", "openWindow", "share"],
  ['.doc-bar button[title^="Export as"]', "openWindow", "export"],
  ['.doc-bar button[title="More"]', "openMenu", "more"],
  [".files-button", "openPanel", "files"],
  [".files-button", "closePanel", "files"],
  [".attach-button", "openPanel", "attachments"],
  [".attach-button", "closePanel", "left"],
  [".cites-button", "openPanel", "citations"],
  [".cites-button", "closePanel", "right"],
];

/** The last change of layout since a view was shown. */
let before: { was: Layout; by: LayoutEvent } | null = null;
let changes = 0;

let panel: HTMLElement | null = null;
let marks: HTMLElement | null = null;
let timer = 0;
let unhear: (() => void) | null = null;

// What leads on is worked out once for each layout, not each second.
let nextOf: Layout | null = null;
let next: Next[] = [];
const nextNow = (): Next[] => {
  const now = layoutNow();
  if (nextOf !== now) {
    nextOf = now;
    next = nextFrom(now);
  }
  return next;
};

// Frames: counted only while Speed is showing.
let frames = 0;
let longest = 0;
let lastFrame = 0;
let perSecond = { frames: 0, longest: 0 };
let counting = 0;
function count(t: number) {
  if (lastFrame) longest = Math.max(longest, t - lastFrame);
  lastFrame = t;
  frames++;
  counting = requestAnimationFrame(count);
}

const ms = (n: number) => `${Math.round(n)} ms`;
const line = (name: string, value: string) => `${name.padStart(8)}  ${value}`;
const named = (n: Next) => `${n.event}${n.variant ? ` ${n.variant}` : ""}`;

/** The control on screen that sends `n`, if one is listed and can be
 *  pressed now (it is what is under its own middle, not covered). */
function controlOf(n: Next): Element | null {
  for (const [selector, event, variant] of CONTROLS) {
    if (event !== n.event || variant !== n.variant) continue;
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      if (top && (el === top || el.contains(top))) return el;
    }
  }
  return null;
}

/** Write each transition beside its control; the ones left over are returned. */
function mark(all: Next[]): Next[] {
  if (!marks) return all;
  marks.replaceChildren();
  const rest: Next[] = [];
  const placed: DOMRect[] = [];
  for (const n of all) {
    const el = controlOf(n);
    if (!el) {
      rest.push(n);
      continue;
    }
    const at = el.getBoundingClientRect();
    const label = document.createElement("div");
    label.className = "dev-mark";
    label.textContent = `${named(n)}\n→ ${n.change}`;
    marks.append(label);
    const w = label.offsetWidth;
    const h = label.offsetHeight;
    // Under the control, or over it at the bottom of the window; inside
    // the window's width; and below any label already there.
    const x = Math.max(2, Math.min(at.left, window.innerWidth - w - 2));
    const up = at.bottom + h + 2 > window.innerHeight;
    let y = up ? at.top - h - 2 : at.bottom + 2;
    const hits = (r: DOMRect) => x < r.right && x + w > r.left && y < r.bottom && y + h > r.top;
    for (let tries = 0; tries < 12 && placed.some(hits); tries++) y += up ? -(h + 1) : h + 1;
    label.style.left = `${x}px`;
    label.style.top = `${y}px`;
    placed.push(new DOMRect(x, y, w, h));
  }
  return rest;
}

/** The layout's lines for the corner. `rest`: the transitions to list
 *  there, grouped by kind. */
export function layoutLines(rest: Next[] = nextNow()): string[] {
  const groups: { event: string; variants: string[]; change: string }[] = [];
  for (const n of rest) {
    const last = groups[groups.length - 1];
    if (last?.event === n.event) last.variants.push(n.variant);
    else groups.push({ event: n.event, variants: n.variant ? [n.variant] : [], change: n.change });
  }
  return [
    line("was", before ? describeLayout(before.was) : "(no change since this was shown)"),
    line("by", before ? describeEvent(before.by) : ""),
    line("now", describeLayout(layoutNow())),
    line("changes", String(changes)),
    line("refused", refusals.length ? `${refusals.length}, last: ${refusals[refusals.length - 1]}` : "0"),
    line("next", `${nextNow().length} events lead on${rest.length < nextNow().length ? `; ${nextNow().length - rest.length} are beside their buttons` : ""}`),
    ...groups.map((g) => line("→", `${g.event}${g.variants.length ? ` (${g.variants.join(", ")})` : ""}: ${g.change}`)),
  ];
}

// The scheduler, watched only while Content is showing: its last slices
// and the last tasks to end, which are over long before the next second.
const SLICES = 48;
const ENDED = 6;
let slices: { ms: number; late: number }[] = [];
let ended: { how: string; key: string; ms: number }[] = [];
const askedAt = new Map<string, number>();
function saw(s: Seen) {
  if (s.is === "slice") {
    slices.push({ ms: s.ms, late: s.late });
    if (slices.length > SLICES) slices.shift();
  } else if (s.is === "asked") askedAt.set(s.key, performance.now());
  else {
    ended.unshift({ how: s.is, key: s.key, ms: performance.now() - (askedAt.get(s.key) ?? performance.now()) });
    askedAt.delete(s.key);
    if (ended.length > ENDED) ended.pop();
  }
}

const BARS = "▁▂▃▄▅▆▇█";
/** Slice lengths as a strip of bars: a full bar is twice the time a slice
 *  is allowed, or longer. */
export const strip = (lengths: number[], allowed: number) => lengths.map((ms) => BARS[Math.min(BARS.length - 1, Math.floor((ms / (allowed * 2)) * BARS.length))]).join("");

const AT = { ready: "can run", wantsLoad: "wants a load", loading: "loading" } as const;

/** The Content lines: what the layout needs, then the scheduler drawn:
 *  its places for loads, its tasks in the order they would run, its last
 *  slices as bars, and the tasks that ended last. */
export function contentLines(): string[] {
  const s = contentStats();
  const p = contentPicture();
  const late = slices.filter((x) => x.late > 50).length;
  return [
    line("needs", needs(layoutNow()).map(keyOf).join(", ") || "(nothing)"),
    line("now", `${{ idle: "idle", yielded: "waiting for its next slice", probing: "holding hints back, checking again soon", slice: "in a slice" }[p.mode]}${p.underPressure ? " · the computer is busy: hints are held" : ""}`),
    line("loads", `[${"#".repeat(Math.min(p.loading.length, p.maxLoads))}${"·".repeat(Math.max(0, p.maxLoads - p.loading.length))}] ${p.loading.length} of ${p.maxLoads} places${p.loading.length ? `: ${p.loading.join(", ")}` : ""}; ${s.mostLoads} at most`),
    line("tasks", `${p.tasks.length} under way, ${s.asked} asked for and not answered, ${s.tasksDropped} dropped, ${s.stepsRun} steps run`),
    ...p.tasks.map((t) => line("", `${t.priority.padEnd(6)} ${AT[t.at].padEnd(12)} ${t.key}`)),
    line("slices", slices.length ? `${strip(slices.map((x) => x.ms), p.sliceMs)}  last ${slices.length}; ${late} started late` : "(none since this was shown)"),
    line("", `longest ${ms(s.longestSlice)} of the ${ms(p.sliceMs)} a slice is allowed`),
    ...ended.map((e, i) => line(i ? "" : "ended", `${e.how.padEnd(7)} ${ms(e.ms).padStart(7)}  ${e.key}`)),
  ];
}

function speedLines(): string[] {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  const times = commandTimes();
  const slowest = [...times.byCommand].sort((a, b) => b[1].slowest - a[1].slowest).slice(0, 4);
  return [
    line("frames", `${perSecond.frames} a second, longest gap ${ms(perSecond.longest)}`),
    line("page", `${document.getElementsByTagName("*").length} elements${memory ? `, ${Math.round(memory.usedJSHeapSize / 1048576)} MB of script memory` : ""}`),
    line("commands", `${times.count} sent since this was shown, ${times.waiting} waiting`),
    ...slowest.map(([cmd, t]) => line("", `${cmd}: slowest ${ms(t.slowest)}, ${t.count}×`)),
  ];
}

function draw() {
  if (!panel) return;
  const parts: string[] = [];
  if (settings.devLayout) parts.push(["LAYOUT", ...layoutLines(mark(nextNow()))].join("\n"));
  if (settings.devContent) parts.push(["CONTENT", ...contentLines()].join("\n"));
  if (settings.devSpeed) parts.push(["SPEED", ...speedLines()].join("\n"));
  panel.textContent = parts.join("\n\n");
}

/** Show or hide the views as the settings say, and start or stop what
 *  they measure. */
function follow() {
  const on = settings.devLayout || settings.devContent || settings.devSpeed;
  countCommands(settings.devSpeed);
  watchContent(settings.devContent ? saw : null);
  if (!settings.devContent) {
    slices = [];
    ended = [];
    askedAt.clear();
  }
  if (settings.devSpeed && !counting) {
    lastFrame = 0;
    counting = requestAnimationFrame(count);
  } else if (!settings.devSpeed && counting) {
    cancelAnimationFrame(counting);
    counting = 0;
  }
  if (!settings.devLayout) {
    marks?.remove();
    marks = null;
  } else if (!marks) {
    marks = document.createElement("div");
    marks.className = "dev-marks";
    marks.setAttribute("aria-hidden", "true");
    document.body.append(marks);
  }
  if (!on) {
    panel?.remove();
    panel = null;
    clearInterval(timer);
    timer = 0;
    unhear?.();
    unhear = null;
    before = null;
    changes = 0;
    nextOf = null;
    next = [];
    return;
  }
  if (!panel) {
    panel = document.createElement("pre");
    panel.className = "dev-panel";
    panel.setAttribute("aria-hidden", "true");
    document.body.append(panel);
    unhear = onLayout((_now, was, by) => {
      before = { was, by };
      changes++;
      // After the screen has been drawn for the new layout: the buttons
      // the labels go beside are there by then.
      setTimeout(draw, 0);
    });
    timer = window.setInterval(() => {
      perSecond = { frames, longest };
      frames = 0;
      longest = 0;
      draw();
    }, 1000);
  }
  draw();
}

/** Keep the developer views as the settings say, from now on. */
export function startDevPanel() {
  window.addEventListener("simplesaurus:dev", follow);
  follow();
}
