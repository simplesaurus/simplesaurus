// Settings → Help → Open-source licences: Simplesaurus's own licence and
// those of everything it's built with, from licences.txt (made at each build
// by scripts/notices.mjs, served with the app's files). A build made without
// it (the dev server before a build) says so.

import { el, nextPaint, openOverlay, placeholder } from "./ui";

/** The list, or null when this build hasn't got one. */
export async function loadLicences(): Promise<string | null> {
  try {
    const r = await fetch("/licences.txt");
    if (!r.ok) return null;
    const text = await r.text();
    // A dev server answers an unknown path with the app's own page.
    return text.trimStart().startsWith("<") ? null : text;
  } catch {
    return null;
  }
}

export async function openLicences() {
  const dialog = el("div", "dialog licences-dialog");
  dialog.setAttribute("role", "dialog");
  dialog.setAttribute("aria-label", "Open-source licences");
  const head = el("header", "dialog-head");
  head.append(el("h2", undefined, "Open-source licences"));
  const intro = el(
    "p",
    "licences-intro",
    "Simplesaurus is free software under the GNU General Public License, version 3 or later, and is built with the open-source software listed here. Each part's licence follows the list.",
  );
  const body = el("div", "licences-body");
  body.append(placeholder("licences-placeholder", [40, 100, 92, 96, 70, 0, 100, 88]));
  const foot = el("footer", "dialog-foot");
  const spacer = el("span", "spacer");
  const close = el("button", "primary", "Close");
  foot.append(spacer, close);
  dialog.append(head, intro, body, foot);
  const shut = openOverlay(dialog, { window: { kind: "licences" } });
  close.addEventListener("click", () => shut());
  close.focus();

  await nextPaint();
  const text = await loadLicences();
  if (text === null) {
    body.replaceChildren(el("p", "licences-missing", "This copy doesn't include the list: it's made when Simplesaurus is built for release. The licences are at https://github.com/simplesaurus/simplesaurus."));
    return;
  }
  const pre = el("pre", "licences-text", text);
  pre.tabIndex = 0;
  body.replaceChildren(pre);
}
