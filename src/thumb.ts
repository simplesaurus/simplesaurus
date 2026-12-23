// Page thumbnails for the home screen: the start of a document rendered as
// a miniature sheet of paper.
//
// The sheet appears at once and its text a moment later: the Markdown work
// is done in a worker (thumb-worker.ts), so a long list of documents never
// holds the window up. Where there's no worker (it couldn't start), it's
// done on the page, a few at a time in idle moments (top of the page
// first). What's drawn is remembered, so coming back to the home page
// draws nothing again.

import { thumbHtml } from "./thumb-html";
import { work } from "./content-driver";
import { load, type Steps } from "./content/scheduler";

/** More than a miniature page shows. */
const SHOWN = 1500;

/** Drawn thumbnails: text → HTML, the most recent last. */
const drawn = new Map<string, string>();
const KEEP = 300;

function remember(text: string, out: string) {
  drawn.delete(text);
  if (drawn.size >= KEEP) drawn.delete(drawn.keys().next().value!);
  drawn.set(text, out);
}

function html(text: string): string {
  const out = drawn.get(text) ?? thumbHtml(text);
  remember(text, out);
  return out;
}

// --------------------------------------------------------------- the worker

/** Thumbnails waiting for their HTML from the worker, by text. */
const waiting = new Map<string, HTMLElement[]>();
let worker: Worker | null | undefined;
function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = typeof Worker === "undefined" ? null : new Worker(new URL("./thumb-worker.ts", import.meta.url), { type: "module" });
    if (worker) {
      worker.onmessage = (e: MessageEvent<{ text: string; html: string }>) => {
        const { text, html: out } = e.data;
        remember(text, out);
        for (const inner of waiting.get(text) ?? []) if (!away.has(inner)) inner.innerHTML = out;
        waiting.delete(text);
      };
      // Broken (or refused): the rest on the page.
      worker.onerror = () => {
        worker?.terminate();
        worker = null;
        for (const [text, inners] of waiting) for (const inner of inners) queue.push({ inner, text, tries: 0 });
        waiting.clear();
        schedule();
      };
    }
  } catch {
    worker = null;
  }
  return worker;
}

// ------------------------------------------------- on the page, if need be

// Thumbnails waiting to be drawn, in the order they were made.
const queue: { inner: HTMLElement; text: string; tries: number }[] = [];

/** Draw what is waiting, one thumbnail a step: the scheduler
 *  (content-driver.ts) runs steps in slices and gives the thread back
 *  between them, so a long list never holds the window up. */
function* drawAll(): Steps<void> {
  while (queue.length) {
    const notYet: typeof queue = [];
    while (queue.length) {
      const t = queue.shift()!;
      if (away.has(t.inner)) continue;
      if (t.inner.isConnected) t.inner.innerHTML = html(t.text);
      // Not on the page yet: try again shortly; still not: it's gone.
      else if (++t.tries < 5) notYet.push(t);
      yield;
    }
    if (!notYet.length) return;
    queue.push(...notYet);
    yield* load(() => new Promise((later) => setTimeout(later, 30)));
  }
}
const schedule = () => void work("thumbnails", drawAll, { keep: "always" });

// ------------------------------------------------------ only those in view

/** Thumbnails scrolled away from, by their inner sheet: left empty. */
const away = new WeakSet<HTMLElement>();
/** Each thumbnail's text, to draw it from when it comes near. */
const texts = new WeakMap<Element, string>();
/** How far outside the view a thumbnail is drawn, so it's there first. */
const NEAR = "600px 0px";
let observer: IntersectionObserver | null | undefined;

/** Draws a thumbnail as it comes near the view and empties it as it goes.
 *  A thumbnail is dozens of elements: a library of 1,500 documents had
 *  50,000 of them on the home page, and every change to the page paid for
 *  them all. */
function getObserver(): IntersectionObserver | null {
  if (observer !== undefined) return observer;
  if (typeof IntersectionObserver === "undefined") return (observer = null);
  // (`scrollMargin` is the margin inside a scrolling area, as the home page
  // is; an engine without it draws a thumbnail as its edge comes into view.)
  const near: IntersectionObserverInit & { scrollMargin: string } = { rootMargin: NEAR, scrollMargin: NEAR };
  return (observer = new IntersectionObserver((entries) => {
    for (const e of entries) {
      const inner = e.target.firstElementChild as HTMLElement | null;
      const text = texts.get(e.target);
      if (!inner || text === undefined) continue;
      if (e.isIntersecting) {
        away.delete(inner);
        if (!inner.firstChild) fill(inner, text);
      } else if (!e.target.closest(".parked")) {
        // (Behind an open document the home page keeps what it shows, so
        // that coming back to it is at once.)
        away.add(inner);
        inner.replaceChildren();
      }
    }
  }, near));
}

export function thumbnail(markdown: string, extraClass = ""): HTMLElement {
  const page = document.createElement("div");
  page.className = `thumb ${extraClass}`.trim();
  page.setAttribute("aria-hidden", "true");
  const inner = document.createElement("div");
  inner.className = "thumb-inner";
  // Up to a line's end, so a line isn't cut in two.
  const end = markdown.indexOf("\n", SHOWN);
  const text = end < 0 ? markdown : markdown.slice(0, end);
  page.append(inner);
  const seen = getObserver();
  if (seen) {
    texts.set(page, text);
    // Drawn before: shown in the first frame.
    const known = drawn.get(text);
    if (known !== undefined) inner.innerHTML = known;
    seen.observe(page);
  } else fill(inner, text);
  return page;
}

/** Put a thumbnail's text in: at once if it was drawn before, or when it
 *  has been. */
function fill(inner: HTMLElement, text: string) {
  const known = drawn.get(text);
  const w = known === undefined ? getWorker() : null;
  if (known !== undefined) inner.innerHTML = known;
  else if (w) {
    const others = waiting.get(text);
    if (others) others.push(inner);
    else {
      waiting.set(text, [inner]);
      w.postMessage(text);
    }
  } else {
    queue.push({ inner, text, tries: 0 });
    schedule();
  }
}
