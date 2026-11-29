// What's new: Settings → What's new lists each version's changes from
// CHANGELOG.md (built into the app), and the first launch after an update
// says so, with a way there. Loaded only when needed (settings.ts, main.ts).

import changelogText from "../CHANGELOG.md?raw";
import { compareVersions, parseChangelog, type Release } from "./changelog";
import { el } from "./ui";

const SEEN = "simplesaurus:seen-version";

/** The released versions this copy knows about, newest first. */
export const releases = (text = changelogText): Release[] =>
  parseChangelog(text)
    .filter((r): r is Release & { version: string } => r.version !== null && r.items.length > 0)
    .sort((a, b) => compareVersions(b.version, a.version));

/** "3 December 2026". */
const longDate = (iso: string) =>
  new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "long", year: "numeric" });

/** A change's text, with its `code` spans as code. */
function itemText(text: string): HTMLElement {
  const li = el("li");
  text.split(/(`[^`]+`)/).forEach((part, i) => li.append(i % 2 ? el("code", undefined, part.slice(1, -1)) : part));
  return li;
}

/** The list for Settings → What's new; `current` is this copy's version. */
export function whatsNewList(current: string, text = changelogText): HTMLElement {
  const box = el("div", "changelog");
  const all = releases(text);
  if (!all.length) {
    box.append(el("p", "setting-detail", "Nothing has been released yet."));
    return box;
  }
  for (const r of all) {
    const sec = el("section", "changelog-version");
    const head = el("h4", "changelog-head", `Simplesaurus ${r.version}`);
    if (r.version === current) head.append(el("span", "changelog-this", "This version"));
    sec.append(head);
    if (r.date) sec.append(el("p", "changelog-date", longDate(r.date)));
    const ul = el("ul");
    for (const item of r.items) ul.append(itemText(item));
    sec.append(ul);
    box.append(sec);
  }
  return box;
}

/** After launching: if this is the first launch since an update, say what
 *  version it is now, with What's new to see the changes. The first launch
 *  ever just remembers the version. */
export function noticeAfterUpdate(current: string, open: () => void, text = changelogText) {
  let seen: string | null = null;
  try {
    seen = localStorage.getItem(SEEN);
    localStorage.setItem(SEEN, current);
  } catch {
    return; // No storage: it would show every launch.
  }
  if (!seen || compareVersions(current, seen) <= 0) return;
  if (!releases(text).some((r) => r.version === current)) return;
  if (document.querySelector(".update-notice")) return; // A newer version's notice is up.
  const box = el("div", "update-notice");
  box.setAttribute("role", "status");
  const close = el("button", "ghost", "Close");
  const see = el("button", "primary", "What's new");
  const actions = el("div", "update-actions");
  actions.append(close, see);
  box.append(el("p", undefined, `Simplesaurus is now version ${current}.`), actions);
  close.addEventListener("click", () => box.remove());
  see.addEventListener("click", () => (box.remove(), open()));
  document.body.append(box);
}
