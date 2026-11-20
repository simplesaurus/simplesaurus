// Page thumbnails for the home screen: the start of a document rendered as
// a miniature sheet of paper.
//
// The sheet appears at once and its text a moment later: the Markdown work
// is done in a worker (thumb-worker.ts), so a long list of documents never
// holds the window up. Where there's no worker (it couldn't start), it's
// done on the page, a few at a time in idle moments. What's drawn is
// remembered, so coming back to the home page draws nothing again.

/** More than a miniature page shows. */
const SHOWN = 1500;

/** Drawn thumbnails: text → HTML, the most recent last. */
const drawn = new Map<string, string>();
const KEEP = 300;

function remember(text: string, html: string) {
  drawn.delete(text);
  if (drawn.size >= KEEP) drawn.delete(drawn.keys().next().value!);
  drawn.set(text, html);
}

// --------------------------------------------------------------- the worker

/** Thumbnails waiting for their HTML from the worker, by text. */
const waiting = new Map<string, HTMLElement[]>();
let worker: Worker | null | undefined;
function getWorker(): Worker | null {
  if (worker !== undefined) return worker;
  try {
    worker = new Worker(new URL("./thumb-worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ text: string; html: string }>) => {
      const { text, html } = e.data;
      remember(text, html);
      for (const inner of waiting.get(text) ?? []) inner.innerHTML = html;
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
  } catch {
    worker = null;
  }
  return worker;
}

// ------------------------------------------------- on the page, if need be

let convert: ((text: string) => string) | null = null;
const html = async (text: string) => {
  convert ??= (await import("./thumb-html")).thumbHtml;
  const out = convert(text);
  remember(text, out);
  return out;
};

// Thumbnails waiting to be drawn, in the order they were made.
const queue: { inner: HTMLElement; text: string; tries: number }[] = [];
let scheduled = false;
const idle = (f: (deadline: { timeRemaining(): number }) => void) =>
  "requestIdleCallback" in window ? requestIdleCallback(f, { timeout: 300 }) : setTimeout(() => f({ timeRemaining: () => 8 }), 16);

async function drawSome(deadline: { timeRemaining(): number }) {
  scheduled = false;
  const notYet: typeof queue = [];
  while (queue.length && deadline.timeRemaining() > 2) {
    const t = queue.shift()!;
    if (t.inner.isConnected) t.inner.innerHTML = await html(t.text);
    // Not on the page yet: try again shortly; still not: it's gone.
    else if (++t.tries < 5) notYet.push(t);
  }
  queue.push(...notYet);
  if (queue.length) schedule();
}
function schedule() {
  if (scheduled) return;
  scheduled = true;
  idle(drawSome);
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
  page.append(inner);
  return page;
}
