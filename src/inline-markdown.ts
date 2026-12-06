// A line of Markdown as elements, for lines the app shows that aren't a
// document: a change in the changelog (Settings → What's new, the notice
// of an update). `code`, **bold** and a link's words; nothing else is
// written in those lines. Anything not understood is shown as it is.

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, kids: (Node | string)[]) => {
  const e = document.createElement(tag);
  e.append(...kids);
  return e;
};

/** `code` first (nothing inside it is Markdown), then **bold**, then a link. */
const PART = /`([^`]+)`|\*\*(.+?)\*\*|\[([^\]]+)\]\([^)\s]+\)/g;

export function inlineMarkdown(text: string): (Node | string)[] {
  const out: (Node | string)[] = [];
  let at = 0;
  for (const m of text.matchAll(PART)) {
    if (m.index > at) out.push(text.slice(at, m.index));
    if (m[1] !== undefined) out.push(el("code", [m[1]]));
    else if (m[2] !== undefined) out.push(el("strong", inlineMarkdown(m[2])));
    else out.push(...inlineMarkdown(m[3] ?? ""));
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
