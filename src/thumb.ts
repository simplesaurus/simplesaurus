// Page thumbnails for the home screen: the start of a document rendered as
// a miniature sheet of paper.

import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { stripSources } from "./diagrams/plugin";
import { stripReview } from "./review/model";

export function thumbnail(markdown: string, extraClass = ""): HTMLElement {
  const page = document.createElement("div");
  page.className = `thumb ${extraClass}`.trim();
  page.setAttribute("aria-hidden", "true");
  const inner = document.createElement("div");
  inner.className = "thumb-inner";
  // micromark escapes raw HTML by default, so this is safe to inject.
  // Hidden comments (writing guidance, template details) are not shown.
  inner.innerHTML = micromark(stripReview(stripSources(markdown)).replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/\{\{date\}\}/g, "—"), {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });
  page.append(inner);
  return page;
}
