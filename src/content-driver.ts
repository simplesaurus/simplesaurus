// The app's content layer: one scheduler for the work that fills a screen,
// told what the layout needs.
//
// src/content/ says how background work is run (in slices, few loads at
// once, the screen's before warm-ups) and knows nothing of the page. This
// file holds the one scheduler the window has, and keeps it told which
// content the layout on screen needs (src/layout/needs.ts): whatever was
// asked for under a key the layout no longer needs is dropped.
//
// What goes through it: the home page's lists, a document's text, a
// document's history, the trash, the drawing of thumbnails, and screens
// made ahead when the pointer rests on what opens them. Saving does not:
// a save belongs to its document and carries on whatever is on screen
// (doc-saves.ts).

import { Content, type Keep, type Loaded } from "./content/content";
import { Scheduler, type Load, type Priority, type Seen, type Steps } from "./content/scheduler";
import { layoutNow, onLayout } from "./layout-driver";
import { keyOf, needs, type ContentKey } from "./layout/needs";

export type { Loaded } from "./content/content";

/** Whether a press or a key is waiting to be handled, where the browser
 *  can say (Chromium; WebKit can't, and a slice there runs its 8 ms). */
const inputPending: () => boolean = (() => {
  const s = typeof navigator === "undefined" ? undefined : (navigator as Navigator & { scheduling?: { isInputPending?: () => boolean } }).scheduling;
  return s?.isInputPending ? () => s.isInputPending!() : () => false;
})();

/** Give the thread back, and carry on straight after whatever was waiting
 *  for it. (A message, not a timer: timers that follow one another are
 *  held to 4 ms each by the browser.) */
const giveWay: (resume: () => void) => void = (() => {
  if (typeof MessageChannel === "undefined" || typeof window === "undefined") return (resume) => void setTimeout(resume, 0);
  const channel = new MessageChannel();
  const waiting: (() => void)[] = [];
  channel.port1.onmessage = () => waiting.shift()?.();
  return (resume) => {
    waiting.push(resume);
    channel.port2.postMessage(null);
  };
})();

const scheduler: Scheduler = new Scheduler({
  giveWay,
  // The scheduler reads the clock between steps: a press that is waiting
  // by then ends the slice, so it is handled before any more work.
  now: () => {
    if (inputPending()) scheduler.pressed();
    return performance.now();
  },
});
const content = new Content(scheduler);

const tell = () => content.need(needs(layoutNow()).map(keyOf));
tell();
onLayout(tell);

/** Load the content `key` of the layout on screen: `start` begins it when
 *  one of the few places for loads is free. Dropped if the layout doesn't
 *  need `key`, now or by the time it arrives. */
export const loadFor = <T>(key: ContentKey, start: Load<T>): Promise<Loaded<T>> => content.load(keyOf(key), start);

/** Run work in slices: `steps` yields between pieces, and a waiting press
 *  is handled between slices. `name` is one piece of work: asked for again
 *  while under way, it runs once more. It is wanted while the layout needs
 *  `keep.with`, or always. */
export const work = <T>(name: string, steps: () => Steps<T>, o: { priority?: Priority; keep: Exclude<Keep, "needed"> }): Promise<Loaded<T>> => content.run(`work:${name}`, steps, o);

/** The value loaded, or `fallback` if it failed. Null if it was dropped. */
export const orElse = <T>(got: Loaded<T>, fallback: T): T | null => (got.is === "ready" ? got.value : got.is === "failed" ? fallback : null);

/** The scheduler as it is now, and a way to be told what it does (null
 *  stops it): for the developer view that draws it (dev-panel.ts). */
export const contentPicture = () => scheduler.picture();
export const watchContent = (hear: ((s: Seen) => void) | null) => scheduler.watch(hear);

/** What the scheduler has done, for the browser checks (scripts/). */
export const contentStats = () => ({ ...scheduler.stats(), asked: content.waiting });
if (typeof window !== "undefined") Object.assign(window, { __simplesaurusContent: { stats: contentStats } });
