// Page thumbnails for the home screen: the start of a document rendered as
// a miniature sheet of paper.
//
// The sheet appears at once and its text is drawn a moment later, a few at
// a time in idle moments (top of the page first), so a long list of
// documents never holds the window up. What's drawn is remembered, so
// coming back to the home page draws nothing again.

import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { mathHtml, mathSyntax } from "./format/maths";
import { stripMeta, withoutFrontMatter } from "./format/meta";
import { stripReview } from "./review/format";
import { work } from "./content-driver";
import { load, type Steps } from "./content/scheduler";

/** More than a miniature page shows. */
const SHOWN = 1500;

/** Drawn thumbnails: text → HTML, the most recent last. */
const drawn = new Map<string, string>();
const KEEP = 300;

function html(text: string): string {
  let out = drawn.get(text);
  if (out === undefined) {
    // micromark escapes raw HTML by default, so this is safe to inject.
    // Hidden comments (writing guidance, template details) are not shown.
    out = micromark(stripReview(withoutFrontMatter(stripMeta(text))).replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/\{\{date\}\}/g, "—"), {
      // Maths as its TeX: KaTeX isn't loaded for the home page.
      extensions: [gfm(), mathSyntax()],
      htmlExtensions: [gfmHtml(), mathHtml(null)],
    })
      // No pictures: a miniature doesn't show them (style.css hides them),
      // and an element that is only hidden still fetches its image, which
      // would tell a web image's server each time the home page is drawn,
      // for a document nobody opened.
      .replace(/<img\b[^>]*>/g, "");
    if (drawn.size >= KEEP) drawn.delete(drawn.keys().next().value!);
  } else drawn.delete(text);
  drawn.set(text, out);
  return out;
}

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
  if (known !== undefined) inner.innerHTML = known;
  else {
    queue.push({ inner, text, tries: 0 });
    schedule();
  }
  page.append(inner);
  return page;
}
