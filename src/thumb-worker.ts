// Thumbnails' HTML made off the page (thumb.ts): the Markdown work, a
// moment for each, would otherwise hold the window up as the home page
// shows. A message is a document's start; the answer, its HTML.

import { thumbHtml } from "./thumb-html";

self.onmessage = (e: MessageEvent<string>) => self.postMessage({ text: e.data, html: thumbHtml(e.data) });
