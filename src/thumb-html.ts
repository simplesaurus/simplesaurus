// A document's start as a thumbnail's HTML (thumb.ts): run in the
// thumbnail worker (thumb-worker.ts), or on the page where there's none.

import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { stripMeta } from "./format/meta";
import { stripReview } from "./review/format";

export function thumbHtml(text: string): string {
  // micromark escapes raw HTML by default, so this is safe to inject.
  // Hidden comments (writing guidance, template details) are not shown.
  return micromark(stripReview(stripMeta(text)).replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/\{\{date\}\}/g, "—"), {
    extensions: [gfm()],
    htmlExtensions: [gfmHtml()],
  });
}
