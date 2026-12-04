// The developer panel: what the app is doing inside, as plain text in a
// corner of the window, for people working on Simplesaurus itself. Off
// unless switched on in Settings → Developers, which also chooses its parts:
//
//   Layout   the layout machine's state (src/layout/): the layout before,
//            the event that changed it, the layout now, the events that
//            would lead on from here, and what was asked for and refused.
//   Content  what the layout needs loaded and what the scheduler has done
//            (src/content-driver.ts).
//   Speed    frames a second and the longest gap between two, the size of
//            the page, memory, and the slowest commands to the Native app.
//
// It is in the page and not a window of the layout: it shows the layout,
// so showing it must not change it. It can't be pressed: clicks go through
// it to the app.
//
// It costs nothing while it is off: nothing listens to the layout, no
// command is timed and no frame is counted until it is shown. On, it is
// one block of text written once a second and when the layout changes.

import { contentStats } from "./content-driver";
import { commandTimes, countCommands } from "./invoke-timing";
import { layoutNow, onLayout, refusals } from "./layout-driver";
import { describeEvent, describeLayout, nextFrom, type Next } from "./layout-describe";
import type { LayoutEvent } from "./layout/events";
import type { Layout } from "./layout/layout";
import { keyOf, needs } from "./layout/needs";
import { settings } from "./settings";

/** The last change of layout since the panel was shown. */
let before: { was: Layout; by: LayoutEvent } | null = null;
let changes = 0;

let panel: HTMLElement | null = null;
let timer = 0;
let unhear: (() => void) | null = null;

// What leads on is worked out once for each layout, not each second.
let nextOf: Layout | null = null;
let next: Next[] = [];

// Frames: counted only while the Speed part is showing.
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

/** The Layout part, a line each. */
export function layoutLines(): string[] {
  const now = layoutNow();
  if (nextOf !== now) {
    nextOf = now;
    next = nextFrom(now);
  }
  return [
    line("was", before ? describeLayout(before.was) : "(no change since the panel was shown)"),
    line("by", before ? describeEvent(before.by) : ""),
    line("now", describeLayout(now)),
    line("changes", String(changes)),
    line("refused", refusals.length ? `${refusals.length}, last: ${refusals[refusals.length - 1]}` : "0"),
    line("next", `${next.length} kinds of event lead on`),
    ...next.map((n) => line("→", `${n.event}${n.variants.length ? ` (${n.variants.join(", ")})` : ""}: ${n.to}`)),
  ];
}

/** The Content part. */
export function contentLines(): string[] {
  const s = contentStats();
  return [
    line("needs", needs(layoutNow()).map(keyOf).join(", ") || "(nothing)"),
    line("asked", `${s.asked} not yet answered`),
    line("tasks", `${s.tasksWaiting} waiting, ${s.tasksDropped} dropped, ${s.stepsRun} steps run`),
    line("loads", `${s.loadsInFlight} under way, ${s.mostLoads} at most`),
    line("slice", `longest ${ms(s.longestSlice)}${s.underPressure ? ", holding hints back" : ""}`),
  ];
}

function speedLines(): string[] {
  const memory = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
  const times = commandTimes();
  const slowest = [...times.byCommand].sort((a, b) => b[1].slowest - a[1].slowest).slice(0, 4);
  return [
    line("frames", `${perSecond.frames} a second, longest gap ${ms(perSecond.longest)}`),
    line("page", `${document.getElementsByTagName("*").length} elements${memory ? `, ${Math.round(memory.usedJSHeapSize / 1048576)} MB of script memory` : ""}`),
    line("commands", `${times.count} sent since the panel was shown, ${times.waiting} waiting`),
    ...slowest.map(([cmd, t]) => line("", `${cmd}: slowest ${ms(t.slowest)}, ${t.count}×`)),
  ];
}

function draw() {
  if (!panel) return;
  const parts: string[] = [];
  if (settings.devLayout) parts.push(["LAYOUT", ...layoutLines()].join("\n"));
  if (settings.devContent) parts.push(["CONTENT", ...contentLines()].join("\n"));
  if (settings.devSpeed) parts.push(["SPEED", ...speedLines()].join("\n"));
  panel.textContent = parts.join("\n\n") || "Nothing chosen to show: Settings → Developers.";
}

/** Show or hide the panel as the settings say, and start or stop what it
 *  measures. */
function follow() {
  const on = settings.devPanel;
  const speed = on && settings.devSpeed;
  countCommands(speed);
  if (speed && !counting) {
    lastFrame = 0;
    counting = requestAnimationFrame(count);
  } else if (!speed && counting) {
    cancelAnimationFrame(counting);
    counting = 0;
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
      draw();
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

/** Keep the developer panel as the settings say, from now on. */
export function startDevPanel() {
  window.addEventListener("simplesaurus:dev", follow);
  follow();
}
