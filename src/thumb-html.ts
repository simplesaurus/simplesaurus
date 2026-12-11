// A document's start as a thumbnail's HTML (thumb.ts): run in the
// thumbnail worker (thumb-worker.ts), or on the page where there's none.
// It has no page to use: no `document`, no `window`.

import { micromark } from "micromark";
import { gfm, gfmHtml } from "micromark-extension-gfm";
import { mathHtml, mathSyntax } from "./format/maths";
import { stripMeta, withoutFrontMatter } from "./format/meta";
import { stripReview } from "./review/format";

export function thumbHtml(text: string): string {
  // micromark escapes raw HTML by default, so this is safe to inject.
  // Hidden comments (writing guidance, template details) are not shown.
  return (
    micromark(stripReview(withoutFrontMatter(stripMeta(text))).replace(/<!--[\s\S]*?(?:-->|$)/g, "").replace(/\{\{date\}\}/g, "—"), {
      // Maths as its TeX: KaTeX isn't loaded for the home page.
      extensions: [gfm(), mathSyntax()],
      htmlExtensions: [gfmHtml(), mathHtml(null)],
    })
      // No pictures: a miniature doesn't show them (style.css hides them),
      // and an element that is only hidden still fetches its image, which
      // would tell a web image's server each time the home page is drawn,
      // for a document nobody opened.
      .replace(/<img\b[^>]*>/g, "")
  );
}
